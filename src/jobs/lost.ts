import type { JobWithMetadata, PgBoss } from 'pg-boss'
import { z } from 'zod'

import { logger, reportFailedJob } from './logging.ts'
import type { QueueSpec } from './queues.ts'
import type { ScheduleRegistry } from './schedules.ts'

/* ПОТЕРЯННЫЕ ЗАДАЧИ. Обработчик не уложился в срок, под убит, остановка не дождалась — итог такой попытки пишет сам pg-boss, и события
   об этом у него нет: задача без повторов исчезла бы молча. Поэтому копию каждой проваленной задачи pg-boss кладёт в общую очередь
   (`deadLetter`), а её потребитель сообщает о тех, чей итог писал не `settle`. */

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

/* Итог от `settle`: он о задаче уже сообщил. */
const settledOutput = z.object({ reason: z.string() })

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

function report(copy: JobWithMetadata<unknown>, schedules: ScheduleRegistry): void {
  if (settledOutput.safeParse(copy.sourceOutput).success) return
  const queue = String(copy.sourceName)
  const reason = reasonOf(copy.sourceOutput)
  const fields = { jobId: copy.sourceId, attempts: Number(copy.sourceRetryCount) + 1, reason }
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
  /* Копии обычных неудач идут сюда же: по одной за опрос всплеск разбирался бы часами. */
  const options = { pollingIntervalSeconds: POLLING_SECONDS, batchSize: 100, includeMetadata: true } as const
  return boss.work(queue, options, async (copies) => {
    for (const copy of copies) report(copy, schedules)
    /* Сразу, а не по `deleteAfterSeconds`: чистка завершённых идёт у pg-boss раз в сутки. */
    await boss.deleteJob(queue, copies)
  })
}
