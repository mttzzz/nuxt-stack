import { isTransientPgError } from '../postgres/transient.ts'
import { createLogger } from '../sentry/runtime/logger.ts'

/* Запись `error` — это issue в Sentry, а pg-boss при падении базы шлёт одну и ту же ошибку на каждом проходе опроса и надзора,
   десятки раз в минуту. Поэтому одинаковый текст пишется раз в окно, а обрыв соединения первую минуту — строкой info: плановое
   переключение пулера или мастера проходит само. */

export const logger = createLogger('jobs')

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

/* Тексты бывают переменными: без потолка ключи копились бы в памяти. */
const THROTTLE_MAX_KEYS = 100

/** Ограничитель одинаковых записей: `undefined` — промолчать, число — писать, столько таких же проглочено с прошлой записи. */
export function createLogThrottle(windowMs: number): (key: string) => number | undefined {
  const seen = new Map<string, { at: number; suppressed: number }>()
  return (key) => {
    const now = Date.now()
    const last = seen.get(key)
    if (last !== undefined && now - last.at < windowMs) {
      last.suppressed += 1
      return undefined
    }
    /* Вставка заново сдвигает ключ в конец: при переполнении уходит тот, что не писался дольше всех. */
    seen.delete(key)
    seen.set(key, { at: now, suppressed: 0 })
    if (seen.size > THROTTLE_MAX_KEYS) {
      const [oldest = key] = seen.keys()
      seen.delete(oldest)
    }
    return last?.suppressed ?? 0
  }
}

const QUIET_MS = 60_000

/** Минута тишины для обрывов соединения. Эпизод открывает обрыв, пришедший через минуту и больше после предыдущего; тишина
 *  отсчитывается от его начала, поэтому затяжной сбой не прячется. Зовётся на каждый обрыв, даже если строку съест ограничитель:
 *  эпизод кончается по тишине, а не по числу записей. */
export function createTransientGate(): () => boolean {
  let episode: { start: number; last: number } | undefined
  return () => {
    const now = Date.now()
    if (episode === undefined || now - episode.last >= QUIET_MS) episode = { start: now, last: now }
    episode.last = now
    return now - episode.start < QUIET_MS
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
