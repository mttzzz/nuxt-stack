import { spyOn } from 'bun:test'

import { until } from './until.ts'

/** What the bus writes to the pod log. In production an `error` record is also an issue in Sentry, `info` is not. */
export function captureLogs() {
  const spies = {
    info: spyOn(console, 'info').mockImplementation(() => {}),
    error: spyOn(console, 'error').mockImplementation(() => {}),
  }
  const of = (level: 'info' | 'error'): Record<string, unknown>[] =>
    spies[level].mock.calls.map(([, message, fields]) => ({ message, ...fields }))
  return {
    /** Records of a level: text and fields together. */
    of,
    clear() {
      for (const spy of Object.values(spies)) spy.mockClear()
    },
    /** Waits until the queues have their consumers attached. */
    attached: (queues: readonly string[]): Promise<true> =>
      until(`потребители ${queues.join(', ')}`, async () => {
        const lines = new Set(of('info').map(({ message }) => message))
        return queues.every((queue) => lines.has(`${queue}: потребитель поставлен`)) ? true : undefined
      }),
  }
}
