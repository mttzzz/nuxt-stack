import type { JobWithMetadata, PgBoss } from 'pg-boss'
import { z } from 'zod'

import { logger, reportFailedJob } from './logging.ts'
import type { QueueSpec } from './queues.ts'
import type { ScheduleRegistry } from './schedules.ts'

/* FAILED JOBS. pg-boss puts a copy of each into a shared queue (`deadLetter`), and only that queue's consumer reports them, from the
   recorded outcome. From the handler itself the event would go out before the write: had the write failed, a second one, "lost", would come
   later for the same job. The outcome of a lost job is written by pg-boss itself: the handler missed the deadline, the pod was killed,
   the shutdown did not wait for it. */

const POLLING_SECONDS = 15

/** The copy holds the job body, which can contain one-time codes: an unread one lives for a day, a read one is deleted by the consumer. */
export const LOST_QUEUE: QueueSpec = {
  expireInSeconds: 60,
  retentionSeconds: 86_400,
  deleteAfterSeconds: 3_600,
  retryLimit: 2,
  retryDelay: 60,
  retryBackoff: false,
}

/* Outcome from `settle`: which event is due for the job. `none`: the handler reports it. */
const failureOutput = z.object({ event: z.enum(['failed', 'final', 'invalid', 'none']), error: z.string() })
export type FailureOutput = z.infer<typeof failureOutput>

/* Outcome from a pod on 1.3.0 or earlier: it has already reported the job itself. Such copies occur only in the middle of a rollout. */
const reportedOutput = z.object({ reason: z.string() })

/* Outcome from pg-boss: the whole error, but from shutdown and supervision a string or `{ message }` in `value`. */
const failure = z.object({ message: z.string() })
const lostOutput = z.union([failure, z.object({ value: z.union([failure, z.string()]) })])

function reasonOf(output: unknown): string {
  const { data } = lostOutput.safeParse(output)
  if (data === undefined) return JSON.stringify(output)
  const cause = 'value' in data ? data.value : data
  return typeof cause === 'string' ? cause : cause.message
}

/* The process went away mid-tick: the shutdown did not wait for it or the heartbeat was lost. A text not listed here remains an error. */
const PROCESS_GONE = /^(?:pg-boss shut down|job heartbeat timeout)/u

const MESSAGES = {
  failed: 'попытки исчерпаны, задача провалена',
  final: 'повтор не поможет, задача провалена',
  invalid: 'тело задачи не по схеме, задача провалена без повторов',
}

/** Event for a job whose outcome was written by `settle`. */
export function reportFailure(
  queue: string,
  jobId: unknown,
  retryCount: number,
  { event, error }: FailureOutput,
): void {
  if (event !== 'none') {
    reportFailedJob(queue, event, MESSAGES[event], { jobId, attempts: retryCount + 1, reason: error })
  }
}

function report(copy: JobWithMetadata<unknown>, schedules: ScheduleRegistry): void {
  const queue = String(copy.sourceName)
  const retryCount = Number(copy.sourceRetryCount)
  const { data: output } = failureOutput.safeParse(copy.sourceOutput)
  if (output !== undefined) {
    reportFailure(queue, copy.sourceId, retryCount, output)
    return
  }
  if (reportedOutput.safeParse(copy.sourceOutput).success) return
  const reason = reasonOf(copy.sourceOutput)
  const fields = { jobId: copy.sourceId, attempts: retryCount + 1, reason }
  /* The next tick will come by itself, and a budget that was not enough will not be enough for it either. */
  if (schedules[queue] !== undefined && PROCESS_GONE.test(reason)) logger.info(`${queue}: задача потеряна`, fields)
  else reportFailedJob(queue, 'lost', 'задача потеряна', fields)
}

/** Registers the consumer of the lost jobs queue. */
export function registerLostWorker(
  boss: Pick<PgBoss, 'work' | 'deleteJob'>,
  queue: string,
  schedules: ScheduleRegistry,
): Promise<string> {
  const options = {
    pollingIntervalSeconds: POLLING_SECONDS,
    /* At one per poll, a spike would take hours to work through. */
    batchSize: 100,
    includeMetadata: true,
    /* The outcome of this queue is written as persistently as for the others (`database.ts`). */
    perJobResults: true,
  } as const
  return boss.work(queue, options, async (copies) => {
    for (const copy of copies) report(copy, schedules)
    /* Immediately, not after `deleteAfterSeconds`: pg-boss cleans up completed jobs once a day. If it fails, the copy lasts until then:
       a rejection would return it to the queue, and the job would be reported again. */
    await boss.deleteJob(queue, copies).catch(() => undefined)
    return copies.map(({ id }) => ({ id, status: 'completed' as const }))
  })
}
