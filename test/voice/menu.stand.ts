/* The built fixture of the menu part and its API: the answers come from the samples through `page.route`. */
import { join } from 'node:path'

import type { BrowserContext, Route } from 'playwright-core'

import { isFields } from '../../src/errors/fields.ts'
import type { SendBody, VoiceMessage, VoiceSummary } from '../../src/voice/types.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { MESSAGES, messageOf, summaryOf } from './menu.samples.ts'

export interface MenuFixture {
  origin: string
  stop: () => Promise<void>
}

export async function startMenuFixture(): Promise<MenuFixture> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/menu'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  const server = spawnServer(dir, {})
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
    const message = messageOf(100 + api.messages.length, body as SendBody)
    api.messages = [message, ...api.messages]
    return message
  }
  const id = Number(/^\/api\/voice\/messages\/(?<id>\d+)\/replies$/u.exec(path)?.groups?.id)
  const message = api.messages.find((one) => one.id === id)!
  const answered: VoiceMessage = {
    ...message,
    state: 'open',
    replies: [...message.replies, { id: 900, from: 'person', text: String(sent.text), at: '2026-12-26T12:30:00.000Z' }],
  }
  api.messages = api.messages.map((one) => (one.id === id ? answered : one))
  return answered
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
    return route.fulfill({ json: answerOf(api, method, pathname, body, origin) })
  })
  await context.route(/\/storage\/\d+$/u, (route) => route.fulfill({ status: 200, body: '' }))
}
