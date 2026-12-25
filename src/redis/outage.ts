/* REDIS CONNECTION OUTAGES. A change of master drops all connections for seconds, and ioredis comes back
   by itself: a short outage is an info line.
   Not back within a minute: one warning, since pod readiness does not check Redis and otherwise
   nobody would see a long downtime.
   A failure that will not go away by itself (WRONGPASS, NOAUTH) is an error immediately.

   There are no timers, time comes as an argument: during an outage ioredis emits `error` and
   `reconnecting` on every retry. */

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

/* ioredis reports some connection drops without a code. */
const TRANSIENT_MESSAGE =
  /connection is closed|stream isn't writeable|connect etimedout|command timed out|socket timeout|reconnect/iu

export interface RedisOutageLog {
  level: 'info' | 'warn' | 'error'
  message: string
}

/** Outage state of one client. The methods follow ioredis events; `null` means there is nothing to log. */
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
