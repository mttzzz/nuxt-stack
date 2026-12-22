import { withScope } from '@sentry/bun'

import { createTransientGate, isTransientPgError } from '../postgres/transient.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
/* Из своего файла, а не из `/logger`: юниты проектов подменяют тот модуль одним `createLogger`. */
import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'

/* Запись `error` — это issue в Sentry, а pg-boss при падении базы шлёт одну и ту же ошибку на каждом проходе опроса и надзора,
   десятки раз в минуту. Поэтому одинаковый текст пишется раз в окно, а обрыв соединения первую минуту — строкой info: плановое
   переключение пулера или мастера проходит само. */

export const logger = createLogger('jobs')

/** Запись `error` о проваленной задаче — со своим issue у каждой очереди. Сам логгер различает события по месту вызова, а оно у всех
 *  очередей одно: пока открыт issue первой, о второй сломанной очереди никто бы не узнал. Id и причины в отпечатке нет: с ними issue
 *  заводился бы на каждую задачу. */
export function reportFailedJob(
  queue: string,
  kind: 'failed' | 'invalid' | 'lost',
  message: string,
  fields: Readonly<Record<string, unknown>>,
): void {
  withScope((scope) => {
    scope.setFingerprint(['jobs', queue, kind])
    logger.error(`${queue}: ${message}`, fields)
  })
}

/* Текст ошибки идёт из драйвера и бывает длинным. */
const TEXT_MAX_CHARS = 500

/* Сбой воркера pg-boss шлёт простым объектом, а не Error. Код стоит на пути обработки ошибок, поэтому не бросает сам. */
function messageOf(value: unknown): string {
  try {
    return String(typeof value === 'object' && value !== null && 'message' in value ? value.message : value)
  } catch {
    return Object.prototype.toString.call(value)
  }
}

/** Отчёт о неудачной попытке старта — шины или потребителя очереди. */
export function createStartFailureReporter(what: string): (error: unknown, attempt: number, retryInMs: number) => void {
  const isQuiet = createTransientGate()
  /* Поломка старта (чужая схема, неверный пароль) сама не проходит: чаще раза в десять минут о ней не напоминаем. */
  const throttle = createLogThrottle(10 * 60_000)
  return (error, attempt, retryInMs) => {
    const text = messageOf(error)
    const fields = { attempt, retryInMs, error: text.slice(0, TEXT_MAX_CHARS) }
    if (isTransientPgError(error) && isQuiet()) logger.info(`${what}, повтор`, fields)
    else if (throttle(text) !== undefined) logger.error(`${what}, повтор`, fields)
  }
}

export interface BusEvents {
  on: {
    (event: 'error', listener: (error: unknown) => void): unknown
    (event: 'warning', listener: (warning: { message: string; data?: object }) => void): unknown
  }
}

/** Вешает слушателей событий шины. `error` обязателен: PgBoss — EventEmitter, и событие без слушателя роняет процесс. */
export function attachBusLogging(boss: BusEvents): void {
  const isQuiet = createTransientGate()
  const throttle = createLogThrottle(5 * 60_000)
  boss.on('error', (error) => {
    const text = messageOf(error)
    const quiet = isTransientPgError(error) && isQuiet()
    /* У тихой строки свой ключ: иначе она заняла бы место записи `error`, которая выйдет на 60-й секунде. */
    const suppressed = throttle(`${quiet ? 'quiet' : 'error'}:${text}`)
    if (suppressed === undefined) return
    const fields = { error: text.slice(0, TEXT_MAX_CHARS), suppressed }
    if (quiet) logger.info('pg-boss: временная ошибка соединения', fields)
    else logger.error('pg-boss: ошибка', fields)
  })
  /* Не сбой, а наблюдение pg-boss: длинная очередь, медленный запрос, дрейф часов. */
  boss.on('warning', ({ message, data }) => {
    const suppressed = throttle(`warning:${message}`)
    if (suppressed !== undefined) logger.info('pg-boss: предупреждение', { warning: message, data, suppressed })
  })
}
