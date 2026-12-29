/* The built fixture of the menu part and its API: the answers come from the samples through `page.route`. */
import { join } from 'node:path'

import type { BrowserContext, Page, Route } from 'playwright-core'

import { isFields } from '../../src/errors/fields.ts'
import type { FileFacts } from '../../src/uploads/rules.ts'
import type { SendBody, SentFile, VoiceFile, VoiceMessage, VoiceSummary } from '../../src/voice/types.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { MESSAGES, messageOf, summaryOf } from './menu.samples.ts'

export interface MenuFixture {
  origin: string
  stop: () => Promise<void>
}

export async function startMenuFixture(): Promise<MenuFixture> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/menu'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'drizzle-orm', 'postgres', 'tailwindcss', 'zod'],
  })
  await buildFixture(dir, {})
  const server = spawnServer(dir, { NUXT_TEST_MODE: '1' })
  const origin = await listeningUrl(server)
  return {
    origin,
    async stop() {
      server.kill()
      await server.exited
      await removeFixture(dir)
    },
  }
}

export interface Write {
  method: string
  path: string
  body: unknown
  /** The operation key. */
  key: string | undefined
}

export interface Api {
  summary: VoiceSummary
  messages: VoiceMessage[]
  reads: string[]
  writes: Write[]
  /** Instead of the answer: a refusal or a dropped connection, at once or when the promise says; a promise of nothing only delays the answer. */
  fault: ((method: string, path: string) => Fault | Promise<Fault | void> | undefined) | undefined
}

/** `refuse`: a 500 of the server; `gateway`: a 503 that never reached it; `unauthorized`: the session is gone. */
export type Fault = 'refuse' | 'drop' | 'gateway' | 'unauthorized'

const REFUSALS = {
  refuse: { status: 500, json: { error: true, status: 500, message: 'Internal Server Error' } },
  gateway: { status: 503, contentType: 'text/html', body: '<html><body>503 Service Unavailable</body></html>' },
  unauthorized: { status: 401, json: { status: 401, message: 'Войдите', data: { code: 'UNAUTHORIZED' } } },
}

export const apiOf = (own: Partial<Pick<Api, 'summary' | 'messages'>> = {}): Api => ({
  summary: own.summary ?? summaryOf(),
  messages: own.messages ?? structuredClone(MESSAGES),
  reads: [],
  writes: [],
  fault: undefined,
})

/** The moment of the tests: the samples are some days old by then, so what is written starts a new message. */
export const NOW = Date.parse('2026-12-30T10:00:00.000Z')

/* The clock of the server goes on with every write: what is sent stands in its order. */
const momentOf = (api: Api): string => new Date(NOW + api.writes.length * 1000).toISOString()

/* The files of a message as the server reads them back: by the ticket each key was given for. */
function filesOf(api: Api, sent: unknown): VoiceFile[] {
  const tickets = api.writes.filter((write) => write.path === '/api/voice/files')
  return ((sent ?? []) as SentFile[]).flatMap(({ key, recording }) => {
    const number = Number(key.split('/')[1])
    const facts = tickets[number - 1]?.body as FileFacts | undefined
    if (!facts) return []
    const id = `s${number}`
    const file = { id, name: facts.name, type: facts.type, size: facts.size, url: `/api/voice/files/${id}` }
    return [recording ? { ...file, recording: { ...recording, transcript: null } } : file]
  })
}

let lastReply = 900

/** The answer of the server to a request of `/api/voice`. */
export function answerOf(api: Api, method: string, path: string, body: unknown, origin: string): unknown {
  if (method === 'GET') return path === '/api/voice' ? api.summary : api.messages
  const sent = isFields(body) ? body : {}
  if (path === '/api/voice/seen') {
    api.summary = { ...api.summary, seen: String(sent.version) }
    return { ok: true }
  }
  if (path === '/api/voice/messages/read') return { ok: true }
  if (path.endsWith('/shown')) return { show: true }
  if (path === '/api/voice/files') {
    const number = api.writes.filter((write) => write.path === path).length
    return { key: `voice/${number}`, uploadUrl: `${origin}/storage/${number}`, headers: {} }
  }
  if (path === '/api/voice/messages') {
    /* The tab's own body: a test checks its shape itself. */
    const message = {
      ...messageOf(100 + api.messages.length, body as SendBody, momentOf(api)),
      files: filesOf(api, sent.files),
      key: api.writes.at(-1)!.key!,
    }
    api.messages = [message, ...api.messages]
    return message
  }
  const id = Number(/^\/api\/voice\/messages\/(?<id>\d+)\/replies$/u.exec(path)?.groups?.id)
  const message = api.messages.find((one) => one.id === id)!
  const answered: VoiceMessage = {
    ...message,
    state: 'open',
    replies: [
      ...message.replies,
      {
        id: ++lastReply,
        from: 'person',
        text: String(sent.text),
        files: filesOf(api, sent.files),
        at: momentOf(api),
        ...(typeof sent.quoted === 'number' && { quoted: sent.quoted }),
      },
    ],
  }
  api.messages = api.messages.map((one) => (one.id === id ? answered : one))
  return answered
}

/* A pixel stands for any picture, a tone for any recording. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

/** A wave file of a tone: what every browser plays and can seek in. */
export function wave(seconds: number): Buffer {
  const rate = 8000
  const samples = rate * seconds
  const out = Buffer.alloc(44 + samples)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + samples, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate, 28)
  out.writeUInt16LE(1, 32)
  out.writeUInt16LE(8, 34)
  out.write('data', 36)
  out.writeUInt32LE(samples, 40)
  for (let at = 0; at < samples; at += 1) out[44 + at] = 128 + Math.round(40 * Math.sin(at / 6))
  return out
}

/** The bytes of a file of a message, as the storage behind the portal would give them. */
export function mediaOf(api: Api, path: string): { contentType: string; body: Buffer } {
  const file = api.messages
    .flatMap(({ files, replies }) => [...files, ...replies.flatMap((reply) => reply.files)])
    .find(({ url }) => url === path)
  if (file?.recording) return { contentType: 'audio/wav', body: wave(file.recording.seconds) }
  if (file?.type.startsWith('image/')) return { contentType: 'image/png', body: PIXEL }
  return { contentType: 'text/plain', body: Buffer.from('file') }
}

/* A player seeks only in what is served by ranges, as a storage serves it. */
function ranged(
  { contentType, body }: { contentType: string; body: Buffer },
  range: string | undefined,
): { status?: number; contentType: string; body: Buffer; headers: Record<string, string> } {
  const { from, to } = /^bytes=(?<from>\d+)-(?<to>\d*)$/u.exec(range ?? '')?.groups ?? {}
  if (from === undefined) return { contentType, body, headers: { 'accept-ranges': 'bytes' } }
  const end = to ? Number(to) : body.length - 1
  return {
    status: 206,
    contentType,
    body: body.subarray(Number(from), end + 1),
    headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${end}/${body.length}` },
  }
}

/** `api` is read at every request: a test changes it as it goes. */
export async function serveApi(context: BrowserContext, api: Api, origin: string): Promise<void> {
  await context.route(/\/api\/voice(?:\/|\?|$)/u, async (route: Route) => {
    const request = route.request()
    const method = request.method()
    const { pathname } = new URL(request.url())
    const body: unknown = method === 'GET' ? undefined : request.postDataJSON()
    if (method === 'GET') api.reads.push(pathname)
    else api.writes.push({ method, path: pathname, body, key: request.headers()['idempotency-key'] })
    const fault = await api.fault?.(method, pathname)
    if (fault === 'drop') return route.abort('connectionreset')
    if (fault) return route.fulfill(REFUSALS[fault])
    if (method === 'GET' && pathname.startsWith('/api/voice/files/')) {
      return route.fulfill(ranged(mediaOf(api, pathname), request.headers().range))
    }
    return route.fulfill({ json: answerOf(api, method, pathname, body, origin) })
  })
  await context.route(/\/storage\/\d+$/u, (route) => route.fulfill({ status: 200, body: '' }))
}

/** What a raised keyboard leaves of the screen; without a height it is away. A rule and not the attribute: a late event of the browser's
 *  own writes the height of the whole screen there. */
export const keyboard = (page: Page, height?: string): Promise<void> =>
  page.evaluate((value) => {
    const sheet = new CSSStyleSheet()
    if (value !== undefined) sheet.replaceSync(`:root { --view-h: ${value} !important }`)
    document.adoptedStyleSheets = [sheet]
  }, height)
