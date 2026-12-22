/* ОБРЫВЫ СОЕДИНЕНИЯ С REDIS. Смена мастера рвёт все соединения на секунды, а ioredis возвращается сам: короткий обрыв — строка info.
   Не вернулся за минуту — одно предупреждение: готовность пода Redis не спрашивает, и долгий простой иначе не увидит никто.
   Отказ, который сам не пройдёт (WRONGPASS, NOAUTH), — error сразу.

   Таймеров нет, время приходит аргументом: во время обрыва ioredis шлёт `error` и `reconnecting` на каждом повторе. */

const WARN_AFTER_MS = 60_000

const TRANSIENT_CODES: Readonly<Record<string, true>> = {
  ETIMEDOUT: true,
  ECONNREFUSED: true,
  ECONNRESET: true,
  ENOTFOUND: true,
  EPIPE: true,
  EAI_AGAIN: true,
  EHOSTUNREACH: true,
  ENETUNREACH: true,
}

/* Часть обрывов ioredis сообщает без кода. */
const TRANSIENT_MESSAGE =
  /connection is closed|stream isn't writeable|connect etimedout|command timed out|socket timeout|reconnect/iu

export interface RedisOutageLog {
  level: 'info' | 'warn' | 'error'
  message: string
}

/** Состояние обрыва одного клиента. Методы — по событиям ioredis; `null` — писать нечего. */
export interface RedisOutageTracker {
  error: (error: Error, now: number) => RedisOutageLog | null
  reconnecting: (now: number) => RedisOutageLog | null
  recovered: (now: number) => RedisOutageLog | null
}

export function createRedisOutageTracker(): RedisOutageTracker {
  let since: number | null = null
  let warned = false
  let lastError: string | null = null

  const interrupted = (now: number, message: string): RedisOutageLog | null => {
    if (since === null) {
      since = now
      return { level: 'info', message }
    }
    if (warned || now - since < WARN_AFTER_MS) return null
    warned = true
    const cause = lastError === null ? '' : ` — ${lastError}`
    return { level: 'warn', message: `нет соединения с Redis ${Math.round((now - since) / 1000)} с${cause}` }
  }

  return {
    error(error, now) {
      const code = 'code' in error ? error.code : undefined
      const transient =
        (typeof code === 'string' && Object.hasOwn(TRANSIENT_CODES, code)) || TRANSIENT_MESSAGE.test(error.message)
      if (!transient) return { level: 'error', message: `ошибка Redis — ${error.message}` }
      lastError = error.message
      return interrupted(now, `соединение с Redis прервано — ${error.message}`)
    },
    reconnecting: (now) => interrupted(now, 'соединение с Redis закрыто, переподключаюсь'),
    recovered(now) {
      if (since === null) return null
      const seconds = Math.round((now - since) / 1000)
      since = null
      warned = false
      lastError = null
      return { level: 'info', message: `соединение с Redis восстановлено через ${seconds} с` }
    },
  }
}
