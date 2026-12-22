import type { JobResult, JobWithMetadata, PgBoss } from 'pg-boss'
import type { output, ZodType } from 'zod'

import { rootCauseMessage } from '../postgres/root-cause.ts'
import { logger, reportFailedJob } from './logging.ts'
import type { QueueSpec } from './queues.ts'

export interface JobInfo {
  readonly id: string
  /** Номер попытки с единицы. */
  readonly attempt: number
  readonly attempts: number
  /** Повторов больше не будет: неудача оставит задачу в `failed`. */
  readonly lastAttempt: boolean
  /** Срабатывает, когда вышел срок задачи, её сняли или шина останавливается. Итог такой попытки уже записан без неё, и если
   *  задача потеряна, в Sentry о ней сообщает шина: обработчику со своим отчётом здесь надо промолчать. */
  readonly signal: AbortSignal
}

/** Обработчик задачи с разобранным телом. Возвращённый объект записывается итогом задачи, исключение проваливает попытку, и
 *  очередь повторит её по своему графику. Доставка — «хотя бы раз»: обработчик обязан быть идемпотентен. */
export type JobHandler<T> = (data: T, job: JobInfo) => Promise<object | void>

export interface WorkOptions {
  /** Уровень записи о последней неудаче: `error` по умолчанию. `info` — у обработчика, который сообщает о ней в Sentry сам:
   *  иначе одна неудача дала бы два события. */
  lastAttemptLevel?: 'error' | 'info'
}

/* Ударов за срок отметки; у pg-boss их два. Все удары, вышедшие за время обрыва сети, пропадают, и отметку спасает первый после него.
   С десятью она переживает обрыв в две трети своего срока, когда бы он ни начался, а с двумя и тремя живую задачу в такой обрыв снимали
   бы. Удар дёшев: UPDATE одной строки по ключу. */
const BEATS_PER_HEARTBEAT = 10

/* Причина отказа хранится в `pgboss.job` и уходит в Sentry. */
const REASON_MAX_CHARS = 500

async function settle<S extends ZodType>(
  queue: string,
  schema: S,
  handler: JobHandler<output<S>>,
  { lastAttemptLevel = 'error' }: WorkOptions,
  job: JobWithMetadata<unknown>,
): Promise<JobResult> {
  const { id, signal } = job
  const body = schema.safeParse(job.data)
  if (!body.success) {
    const issues = body.error.issues.map(({ path, message }) => `${path.map(String).join('.') || '(тело)'}: ${message}`)
    reportFailedJob(queue, 'invalid', 'тело задачи не по схеме, задача провалена без повторов', { jobId: id, issues })
    /* Разбираемым тело не станет, а `deadletter` — единственный исход «без повторов». */
    return { id, status: 'deadletter', output: { reason: 'invalid_payload', issues } }
  }

  const attempt = job.retryCount + 1
  const attempts = job.retryLimit + 1
  const lastAttempt = attempt >= attempts
  try {
    const result = await handler(body.data, { id, attempt, attempts, lastAttempt, signal })
    return { id, status: 'completed', ...(result === undefined ? {} : { output: result }) }
  } catch (error) {
    const reason = rootCauseMessage(error).slice(0, REASON_MAX_CHARS)
    const fields = { jobId: id, attempt, attempts, reason }
    /* Итог уже записал pg-boss, и о потерянной задаче скажет очередь потерянных (`lost.ts`): отсюда вышло бы второе событие. */
    if (signal.aborted) logger.info(`${queue}: прерванная попытка завершилась ошибкой`, fields)
    else if (!lastAttempt) logger.info(`${queue}: попытка не удалась, повтор по графику очереди`, fields)
    else if (lastAttemptLevel === 'info') logger.info(`${queue}: попытки исчерпаны, задача провалена`, fields)
    else reportFailedJob(queue, 'failed', 'попытки исчерпаны, задача провалена', fields)
    return { id, status: 'failed', output: { reason } }
  }
}

/** Ставит потребителя очереди на запущенную шину и отдаёт id его воркера. Каждый потребитель — ещё один опросчик очереди. */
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
    /* `includeMetadata` даёт номер последней попытки, `perJobResults` — исход «без повторов». */
    {
      pollingIntervalSeconds,
      heartbeatRefreshSeconds: heartbeatSeconds && heartbeatSeconds / BEATS_PER_HEARTBEAT,
      includeMetadata: true,
      perJobResults: true,
    },
    (jobs) => Promise.all(jobs.map((job) => settle(queue, schema, handler, options, job))),
  )
}
