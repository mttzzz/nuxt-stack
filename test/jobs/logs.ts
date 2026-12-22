import { spyOn } from 'bun:test'

/** Что шина пишет в журнал пода. Запись `error` в проде — ещё и issue в Sentry, `info` — нет. */
export function captureLogs() {
  const spies = {
    info: spyOn(console, 'info').mockImplementation(() => {}),
    error: spyOn(console, 'error').mockImplementation(() => {}),
  }
  return {
    /** Записи уровня: текст и поля вместе. */
    of(level: 'info' | 'error'): Record<string, unknown>[] {
      return spies[level].mock.calls.map(([, message, fields]) => ({ message, ...fields }))
    },
    clear() {
      for (const spy of Object.values(spies)) spy.mockClear()
    },
  }
}
