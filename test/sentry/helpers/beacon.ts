import { mock } from 'bun:test'
import { createContext, runInContext } from 'node:vm'

import type { ChunkReloadBlockedEventDetail, LoadTimeoutDetail } from '../../../src/deploy-guard/events.ts'
import { type EarlyBeaconOptions, buildEarlyBeaconScript } from '../../../src/sentry/build/early-beacon.ts'
import type { Sender } from '../../../src/sentry/runtime/utils/browser-event.ts'
import type { SentryEvent } from './fake-sentry.ts'

export const OPTIONS: EarlyBeaconOptions = {
  dsn: 'https://key@sentry.example.com/42',
  tunnelEndpoint: '/api/sentry-tunnel',
  release: 'a1b2c3d',
  disabledRoutes: [],
  version: '1.0.0',
}
export const PAGE = 'https://app.example.com/invite/abc?from=mail'

interface Init {
  body: string
  keepalive: boolean
  method: string
}

export const eventOf = (envelope: string): SentryEvent & { event_id: string } => JSON.parse(envelope.split('\n')[2]!)

/** The script from <head> in a separate global that has only `window`: access to anything else is a ReferenceError, not someone else's value. */
export function openDocument(
  options: Partial<EarlyBeaconOptions> = {},
  {
    page = PAGE,
    referrer = '',
    userAgent = 'Старый браузер',
    answer = () => Promise.resolve(new Response('{}')),
  }: { page?: string; referrer?: string; userAgent?: string; answer?: (init: Init) => Promise<Response> } = {},
) {
  const listeners = new Map<string, (event: { detail: unknown }) => void>()
  const fetchMock = mock((_url: string, init: Init) => answer(init))
  const { href, hostname, pathname } = new URL(page)
  const navigator = { userAgent, onLine: true }
  const window: { __nuxtStackSentry?: Sender } & Record<string, unknown> = {
    location: { href, hostname, pathname },
    document: { referrer },
    navigator,
    crypto,
    Blob,
    fetch: fetchMock,
    addEventListener: (type: string, listener: (event: { detail: unknown }) => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  }
  runInContext(buildEarlyBeaconScript({ ...OPTIONS, ...options }), createContext({ window }))
  const tell = (type: string, detail?: unknown) => listeners.get(type)?.({ detail })
  return {
    sender: window.__nuxtStackSentry,
    navigator,
    fetchMock,
    chunk: (detail: ChunkReloadBlockedEventDetail) => tell('app:chunk-reload-blocked', detail),
    timeout: (detail: LoadTimeoutDetail) => tell('app:load-timeout', detail),
    online: () => tell('online'),
    events: () => fetchMock.mock.calls.map(([, { body }]) => eventOf(body)),
  }
}
