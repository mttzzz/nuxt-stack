import type { JobResult, JobWithMetadata, PgBoss } from 'pg-boss'
import type { output, ZodType } from 'zod'

import { rootCauseMessage } from '../postgres/root-cause.ts'
import { clip } from '../sentry/runtime/utils/clip.ts'
import { logger } from './logging.ts'
import { type FailureOutput, reportFailure } from './lost.ts'
import type { QueueSpec } from './queues.ts'

export interface JobInfo {
  readonly id: string
  /** Attempt number, starting from one. */
  readonly attempt: number
  readonly attempts: number
  /** There will be no more retries: a failure leaves the job in `failed`. */
  readonly lastAttempt: boolean
  /** Fires when the job's deadline has passed, the job was removed or the bus is stopping. The outcome of such an
   *  attempt is already recorded without it, and if the job is lost, the bus reports it to Sentry: a handler with its
   *  own report must stay silent here. */
  readonly signal: AbortSignal
}

/** Job handler with the parsed body. The returned object is recorded as the job's result, an exception fails the
 *  attempt, and the queue retries it on its own schedule. Delivery is "at least once": the handler must be
 *  idempotent. */
export type JobHandler<T> = (data: T, job: JobInfo) => Promise<object | void>

export interface WorkOptions {
  /** Log level for the last failure: `error` by default. `info` is for a handler that reports it to Sentry itself:
   *  otherwise one failure would produce two events. */
  lastAttemptLevel?: 'error' | 'info'
}

/* Beats per heartbeat deadline; pg-boss has two. All beats due during a network outage are lost, and the first one
   after it saves the heartbeat. With ten it survives an outage of two thirds of its deadline, whenever that outage
   starts, while with two or three a live job would be removed during such an outage. A beat is cheap: an UPDATE of
   one row by key. */
const BEATS_PER_HEARTBEAT = 10

const REASON_MAX_CHARS = 500

/* The failure reason is stored in `pgboss.job` and goes to Sentry. `jsonb` accepts neither a null character nor half
   of a surrogate pair: with them, the outcome itself would not be written either. */
const storable = (text: string): string => clip(text, REASON_MAX_CHARS).toWellFormed().replaceAll('\0', '')

async function settle<S extends ZodType>(
  queue: string,
  schema: S,
  handler: JobHandler<output<S>>,
  { lastAttemptLevel = 'error' }: WorkOptions,
  job: JobWithMetadata<unknown>,
): Promise<JobResult> {
  const { id, signal } = job
  /* A failed job is reported by the consumer of lost jobs, from the recorded outcome (`lost.ts`). It will not see
     a job enqueued before its queue got such a copy. */
  const failed = (status: 'failed' | 'deadletter', output: FailureOutput, isFinal: boolean): JobResult => {
    if (isFinal && !job.deadLetter) reportFailure(queue, id, job.retryCount, output)
    return { id, status, output }
  }
  const body = schema.safeParse(job.data)
  if (!body.success) {
    const issues = body.error.issues.map(({ path, message }) => `${path.map(String).join('.') || '(тело)'}: ${message}`)
    /* The body will never become parsable, and `deadletter` is the only "no retries" outcome. */
    return failed('deadletter', { event: 'invalid', error: storable(issues.join('; ')) }, true)
  }

  const attempt = job.retryCount + 1
  const attempts = job.retryLimit + 1
  const lastAttempt = attempt >= attempts
  try {
    const result = await handler(body.data, { id, attempt, attempts, lastAttempt, signal })
    return { id, status: 'completed', ...(result === undefined ? {} : { output: result }) }
  } catch (error) {
    const reason = storable(rootCauseMessage(error))
    const fields = { jobId: id, attempt, attempts, reason }
    /* pg-boss has already recorded the outcome of the aborted attempt. */
    if (signal.aborted) logger.info(`${queue}: прерванная попытка завершилась ошибкой`, fields)
    else if (lastAttempt) logger.info(`${queue}: последняя попытка не удалась`, fields)
    else logger.info(`${queue}: попытка не удалась, повтор по графику очереди`, fields)
    const event = lastAttemptLevel === 'info' ? 'none' : 'failed'
    return failed('failed', { event, error: reason }, lastAttempt && !signal.aborted)
  }
}

/** Registers a queue consumer on the running bus and returns its worker id. Each consumer is one more poller of the queue. */
export function registerWorker<S extends ZodType>(
  boss: Pick<PgBoss, 'work'>,
  queue: string,
  { pollingIntervalSeconds = 5, heartbeatSeconds }: QueueSpec,
  schema: S,
  handler: JobHandler<output<S>>,
  options: WorkOptions,
): Promise<string> {
  return boss.work(
    queue,
    /* `includeMetadata` gives the last attempt number, `perJobResults` the "no retries" outcome. */
    {
      pollingIntervalSeconds,
      heartbeatRefreshSeconds: heartbeatSeconds && heartbeatSeconds / BEATS_PER_HEARTBEAT,
      includeMetadata: true,
      perJobResults: true,
    },
    (jobs) => Promise.all(jobs.map((job) => settle(queue, schema, handler, options, job))),
  )
}
