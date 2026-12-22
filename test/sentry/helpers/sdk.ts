import { type BunOptions, close, flush, initWithoutDefaultIntegrations } from '@sentry/bun'

import type { SentryEvent } from './fake-sentry.ts'

/** Настоящий SDK в процессе теста: события остаются в памяти в том виде, в каком ушли бы на провод. */
export function startSdk(options: BunOptions) {
  const events: SentryEvent[] = []
  initWithoutDefaultIntegrations({
    dsn: 'https://key@sentry.example.com/1',
    transport: () => ({
      send: ([, items]) => {
        for (const [header, payload] of items) {
          if (header.type === 'event') events.push(JSON.parse(JSON.stringify(payload)))
        }
        return Promise.resolve({})
      },
      flush: () => Promise.resolve(true),
    }),
    ...options,
  })
  return {
    /** События, отправленные с прошлого вызова. */
    async take(): Promise<SentryEvent[]> {
      await flush(1000)
      return events.splice(0)
    },
    stop: () => close(1000),
  }
}

export const titlesOf = (events: SentryEvent[]): (string | undefined)[] =>
  events.map(({ exception, message }) => {
    const value = exception?.values.at(-1)
    return value === undefined ? message : `${value.type}: ${value.value}`
  })
