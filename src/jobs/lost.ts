import type { JobWithMetadata, PgBoss } from 'pg-boss'
import { z } from 'zod'

import { logger, reportFailedJob } from './logging.ts'
import type { QueueSpec } from './queues.ts'
import type { ScheduleRegistry } from './schedules.ts'

/* ПРОВАЛЕННЫЕ ЗАДАЧИ. Копию каждой pg-boss кладёт в общую очередь (`deadLetter`), и сообщает о них только её потребитель — по записанному
   итогу. Из самого обработчика событие ушло бы раньше записи: не удалась она — и о той же задаче позже пришло бы второе, «потеряна». Итог
   потерянной пишет сам pg-boss: обработчик не уложился в срок, под убит, остановка не дождалась. */

const POLLING_SECONDS = 15

/** В копии лежит тело задачи, а в нём бывают одноразовые коды: непрочитанная живёт сутки, прочитанную удаляет потребитель. */
export const LOST_QUEUE: QueueSpec = {
  expireInSeconds: 60,
  retentionSeconds: 86_400,
  deleteAfterSeconds: 3_600,
  retryLimit: 2,
  retryDelay: 60,
  retryBackoff: false,
}

/* Итог от `settle`: какое событие причитается задаче. `none` — о ней сообщает обработчик. */
const failureOutput = z.object({ event: z.enum(['failed', 'invalid', 'none']), error: z.string() })
export type FailureOutput = z.infer<typeof failureOutput>

/* Итог от пода на 1.3.0 и раньше: он уже сообщил о задаче сам. Такие копии бывают только посреди выкатки. */
const reportedOutput = z.object({ reason: z.string() })

/* Итог от pg-boss: ошибка целиком, а от остановки и надзора — строка или `{ message }` в `value`. */
const failure = z.object({ message: z.string() })
const lostOutput = z.union([failure, z.object({ value: z.union([failure, z.string()]) })])

function reasonOf(output: unknown): string {
  const { data } = lostOutput.safeParse(output)
  if (data === undefined) return JSON.stringify(output)
  const cause = 'value' in data ? data.value : data
  return typeof cause === 'string' ? cause : cause.message
}

/* Процесс ушёл посреди тика: остановка не дождалась или пропала отметка. Текст, которого здесь нет, остаётся ошибкой. */
const PROCESS_GONE = /^(?:pg-boss shut down|job heartbeat timeout)/u

const MESSAGES = {
  failed: 'попытки исчерпаны, задача провалена',
  invalid: 'тело задачи не по схеме, задача провалена без повторов',
}

/** Событие о задаче, чей итог записал `settle`. */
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
  /* Следующий тик придёт сам, а бюджет, которого не хватило, не хватит и ему. */
  if (schedules[queue] !== undefined && PROCESS_GONE.test(reason)) logger.info(`${queue}: задача потеряна`, fields)
  else reportFailedJob(queue, 'lost', 'задача потеряна', fields)
}

/** Ставит потребителя очереди потерянных. */
export function registerLostWorker(
  boss: Pick<PgBoss, 'work' | 'deleteJob'>,
  queue: string,
  schedules: ScheduleRegistry,
): Promise<string> {
  const options = {
    pollingIntervalSeconds: POLLING_SECONDS,
    /* По одной за опрос всплеск разбирался бы часами. */
    batchSize: 100,
    includeMetadata: true,
    /* Итог этой очереди записывается так же упорно, как у остальных (`database.ts`). */
    perJobResults: true,
  } as const
  return boss.work(queue, options, async (copies) => {
    for (const copy of copies) report(copy, schedules)
    /* Сразу, а не по `deleteAfterSeconds`: чистка завершённых идёт у pg-boss раз в сутки. Не удалось — копия доживёт до неё: отказ вернул
       бы её в очередь, и о задаче сообщили бы снова. */
    await boss.deleteJob(queue, copies).catch(() => undefined)
    return copies.map(({ id }) => ({ id, status: 'completed' as const }))
  })
}
