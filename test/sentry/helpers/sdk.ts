import { type BunOptions, close, flush, initWithoutDefaultIntegrations } from '@sentry/bun'

import type { SentryEvent } from './fake-sentry.ts'

/** The real SDK in the test process: events stay in memory in the form in which they would have gone over the wire. */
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
    /** Events sent since the previous call. */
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
