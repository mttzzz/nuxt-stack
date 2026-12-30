/* Sentry on localhost: an event receiver and just enough API for the build plugin to create a release and upload the maps. */

import { gunzipSync, inflateRawSync } from 'node:zlib'

interface Stacktrace {
  frames?: { filename?: string; function?: string; lineno?: number; colno?: number; in_app?: boolean }[]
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
  /** Files of the uploaded bundles by their names: scripts, maps and `manifest.json` of each bundle. */
  uploaded: () => { name: string; text: string }[]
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

/* An uploaded bundle is a zip, read from its directory at the end; its own first bytes count in the offsets. */
function filesOf(zip: Buffer): { name: string; text: string }[] {
  const end = zip.lastIndexOf('PK\u0005\u0006')
  const files: { name: string; text: string }[] = []
  let at = zip.readUInt32LE(end + 16)
  for (let index = 0; index < zip.readUInt16LE(end + 10); index += 1) {
    const [method, size] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20)]
    const nameSize = zip.readUInt16LE(at + 28)
    const local = zip.readUInt32LE(at + 42)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const body = zip.subarray(start, start + size)
    files.push({
      name: zip.toString('utf8', at + 46, at + 46 + nameSize),
      text: (method === 0 ? body : inflateRawSync(body)).toString(),
    })
    at += 46 + nameSize + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return files
}

interface FakeOptions {
  key?: string
  /** The only token the API takes; any by default. */
  token?: string
  /** `false`: a store without releases, it answers 404 about them. */
  hasReleases?: boolean
}

export function startFakeSentry({ key = 'key', token, hasReleases = true }: FakeOptions = {}): FakeSentry {
  const chunks = new Map<string, Buffer>()
  const bundles: Buffer[] = []
  const envelopes: string[] = []
  const keys: string[] = []
  let mode: Mode = 'well'
  const apiCalls: string[] = []
  let events: SentryEvent[] = []
  let onArrival: (() => void) | undefined

  const server: Bun.Server<undefined> = Bun.serve({
    port: 0,
    /* Silence is up to `behave`, not to Bun. */
    idleTimeout: 0,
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
      const body = Buffer.from(await request.arrayBuffer())
      apiCalls.push(`${request.method} ${pathname}`)
      if (token !== undefined && request.headers.get('authorization') !== `Bearer ${token}`) {
        return Response.json({ detail: 'Invalid token' }, { status: 401 })
      }
      if (!hasReleases && pathname.includes('/releases/'))
        return Response.json({ detail: 'Not found' }, { status: 404 })
      if (pathname.includes('chunk-upload') && request.method === 'GET') {
        return Response.json({
          url: new URL(pathname, request.url).href,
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
      if (pathname.includes('chunk-upload')) {
        const { headers } = request
        const parts: Iterable<unknown> = (await new Response(body, { headers }).formData()).values()
        for (const part of parts) {
          if (!(part instanceof Blob)) continue
          const chunk = gunzipSync(await part.arrayBuffer())
          chunks.set(new Bun.CryptoHasher('sha1').update(chunk).digest('hex'), chunk)
        }
        return Response.json({})
      }
      if (pathname.includes('assemble')) {
        const { chunks: wanted }: { chunks: string[] } = JSON.parse(body.toString())
        const missingChunks = wanted.filter((hash) => !chunks.has(hash))
        if (missingChunks.length > 0) return Response.json({ state: 'not_found', missingChunks })
        bundles.push(Buffer.concat(wanted.map((hash) => chunks.get(hash)!)))
        return Response.json({ state: 'ok', missingChunks: [] })
      }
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
    uploaded: () => bundles.flatMap(filesOf),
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
