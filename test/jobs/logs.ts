import { spyOn } from 'bun:test'

import { until } from './until.ts'

/** Что шина пишет в журнал пода. Запись `error` в проде — ещё и issue в Sentry, `info` — нет. */
export function captureLogs() {
  const spies = {
    info: spyOn(console, 'info').mockImplementation(() => {}),
    error: spyOn(console, 'error').mockImplementation(() => {}),
  }
  const of = (level: 'info' | 'error'): Record<string, unknown>[] =>
    spies[level].mock.calls.map(([, message, fields]) => ({ message, ...fields }))
  return {
    /** Записи уровня: текст и поля вместе. */
    of,
    clear() {
      for (const spy of Object.values(spies)) spy.mockClear()
    },
    /** Ждёт, пока у очередей не встанут потребители. */
    attached: (queues: readonly string[]): Promise<true> =>
      until(`потребители ${queues.join(', ')}`, async () => {
        const lines = new Set(of('info').map(({ message }) => message))
        return queues.every((queue) => lines.has(`${queue}: потребитель поставлен`)) ? true : undefined
      }),
  }
}
