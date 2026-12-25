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

export interface FakeSentry {
  dsn: string
  url: string
  /** Bodies of all envelopes as is. */
  envelopes: string[]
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

export function startFakeSentry(): FakeSentry {
  const envelopes: string[] = []
  const apiCalls: string[] = []
  let events: SentryEvent[] = []
  let onArrival: (() => void) | undefined

  const server: Bun.Server<undefined> = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      if (pathname.endsWith('/envelope/')) {
        const envelope = await request.text()
        /* The key comes in the address (a server SDK) or in the envelope itself (a tunnel). Without it the real one refuses. */
        const [header = ''] = envelope.split('\n')
        if (!searchParams.has('sentry_key') && !request.headers.has('x-sentry-auth') && !header.includes('"dsn"')) {
          return Response.json({ detail: 'missing authorization information' }, { status: 401 })
        }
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
    dsn: `http://key@127.0.0.1:${server.port}/42`,
    url: `http://127.0.0.1:${server.port}`,
    envelopes,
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
