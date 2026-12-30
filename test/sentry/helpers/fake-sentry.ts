/* Sentry on localhost: an event receiver and just enough API for the build plugin to create a release and upload the maps. */

interface Stacktrace {
  frames?: { filename?: string; function?: string; lineno?: number; colno?: number }[]
}

export interface SentryEvent {
  timestamp?: number
  message?: string
  level?: string
  logger?: string
  release?: string
  exception?: {
    values: {
      type?: string
      value?: string
      mechanism?: { type?: string; handled?: boolean; synthetic?: boolean }
      stacktrace?: Stacktrace
    }[]
  }
  threads?: { values: { stacktrace?: Stacktrace }[] }
  debug_meta?: { images?: { type?: string; code_file?: string; debug_id?: string }[] }
  fingerprint?: string[]
  tags?: Record<string, string>
  extra?: Record<string, unknown>
  contexts?: Record<string, Record<string, unknown>>
  breadcrumbs?: {
    category?: string
    message?: string
    level?: string
    data?: Record<string, unknown>
    timestamp?: number
  }[]
  user?: Record<string, string>
  request?: { url?: string; method?: string; headers?: Record<string, string>; query_string?: string; data?: unknown }
  sdk?: { name?: string; version?: string }
}

type Mode = 'well' | 'refuse' | 'silent'

export interface FakeSentry {
  dsn: string
  url: string
  /** Bodies of all envelopes as is. */
  envelopes: string[]
  /** The keys the envelopes came with, in the same order: from `X-Sentry-Auth` or from the address. */
  keys: string[]
  /** How it answers from now on: as it should, with a refusal, or not at all. */
  behave: (mode: Mode) => void
  /** Requests to the releases and maps API: `METHOD path`. */
  apiCalls: string[]
  /** Events that arrived since the previous call. */
  takeEvents: () => SentryEvent[]
  /** Waits for an event with this message and returns everything that arrived before it. */
  eventsBefore: (message: string) => Promise<SentryEvent[]>
  stop: () => Promise<void>
}

/** The envelope's events. */
export function eventsOf(envelope: string): SentryEvent[] {
  const [, ...lines] = envelope.split('\n')
  return lines
    .filter((_line, index) => index % 2 === 1 && lines[index - 1]!.includes('"type":"event"'))
    .map((line) => JSON.parse(line))
}

/* The key comes in the address (a server SDK) or in the header (a tunnel). */
function keyOf({ url, headers }: Request): string | undefined {
  const auth = /^Sentry .*\bsentry_key=(?<key>\w+)/u.exec(headers.get('x-sentry-auth') ?? '')
  return new URL(url).searchParams.get('sentry_key') ?? auth?.groups?.key
}

export function startFakeSentry(key = 'key'): FakeSentry {
  const envelopes: string[] = []
  const keys: string[] = []
  let mode: Mode = 'well'
  const apiCalls: string[] = []
  let events: SentryEvent[] = []
  let onArrival: (() => void) | undefined

  const server: Bun.Server<undefined> = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      if (mode === 'silent') return await new Promise<never>(() => {})
      if (mode === 'refuse') return Response.json({ detail: 'refused' }, { status: 403 })
      if (pathname.endsWith('/envelope/')) {
        const envelope = await request.text()
        const sentKey = keyOf(request)
        /* Sentry itself would take the key of the envelope's own header too, other stores do not. */
        if (sentKey !== key) return Response.json({ detail: 'missing or wrong sentry_key' }, { status: 401 })
        keys.push(sentKey)
        envelopes.push(envelope)
        events.push(...eventsOf(envelope))
        onArrival?.()
        return Response.json({})
      }
      await request.arrayBuffer()
      apiCalls.push(`${request.method} ${pathname}`)
      if (pathname.includes('chunk-upload') && request.method === 'GET') {
        return Response.json({
          url: new URL(pathname, server.url).href,
          chunkSize: 8_388_608,
          chunksPerRequest: 64,
          maxFileSize: 2_147_483_648,
          maxRequestSize: 33_554_432,
          concurrency: 1,
          hashAlgorithm: 'sha1',
          compression: ['gzip'],
          accept: ['debug_files', 'release_files', 'sources', 'artifact_bundles', 'artifact_bundles_v2'],
        })
      }
      if (pathname.includes('/repos/')) {
        /* `set-commits --auto` looks up the repository by the name from git remote. */
        const name = searchParams.get('query')
        return Response.json(
          name === null ? [] : [{ id: '1', name, provider: { id: 'integrations:github' }, status: 'active' }],
        )
      }
      if (pathname.includes('assemble')) return Response.json({ state: 'ok', missingChunks: [] })
      return Response.json({})
    },
  })
  function takeEvents(): SentryEvent[] {
    const taken = events
    events = []
    return taken
  }
  return {
    /* The key is letters and digits only: otherwise the SDK silently rejects the DSN. */
    dsn: `http://${key}@127.0.0.1:${server.port}/42`,
    url: `http://127.0.0.1:${server.port}`,
    envelopes,
    keys,
    behave(next) {
      mode = next
    },
    apiCalls,
    takeEvents,
    async eventsBefore(message) {
      const isMarker = (event: SentryEvent): boolean => event.message === message
      const { promise, resolve } = Promise.withResolvers<void>()
      onArrival = () => {
        if (events.some(isMarker)) resolve()
      }
      onArrival()
      await promise
      return takeEvents().filter((event) => !isMarker(event))
    },
    stop: () => server.stop(true),
  }
}
