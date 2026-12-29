/* A portal in its production build behind one address with the real gate and the real Centrifugo, as in the cluster:
   `/connection/*` goes to Centrifugo, the rest to the portal. The front is ours, so that a network can be bad. */

import { cp, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { ServerWebSocket } from 'bun'
import type { Browser, BrowserContext, Page } from 'playwright-core'

import { startRealtime } from '../../src/realtime/gate/kit.ts'
import { type Circle, type Frame, type GateCalls, REPORT_HEADER } from '../../src/realtime/protocol.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { ask, KEYS } from './gate-helpers.ts'

interface Link {
  upstream: WebSocket
  early: string[]
}

/** What the first frame of a connection carried. */
export interface Connect {
  token: string
  isRecovering: boolean
}

export interface Read {
  name: string
  user: string
  isCaused: boolean
  cache: string | null
}

const sleep = (ms: number): Promise<void> => Bun.sleep(ms)

export async function until(done: () => boolean | Promise<boolean>, what = 'условие', ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${what}`)
    await sleep(10)
  }
}

interface StandOptions {
  redis?: string
  build?: Record<string, string>
  /** Files that go over those of the fixture, what they import beside, and the environment of the server. */
  overlay?: string
  project?: string[]
  env?: Record<string, string>
}

export async function startStand({ redis, build = {}, overlay, project = [], env = {} }: StandOptions = {}) {
  const [kit, dir] = await Promise.all([
    startRealtime({ portals: KEYS, ...(redis !== undefined && { redis }) }),
    installFixture({
      fixture: join(import.meta.dir, 'fixtures/client-app'),
      project: ['@iconify-json', '@nuxt', '@tanstack', 'centrifuge', 'tailwindcss', ...project],
    }),
  ])
  if (overlay !== undefined) await cp(overlay, dir, { recursive: true })
  await buildFixture(dir, build)
  const app = spawnServer(dir, { REALTIME_GATE_URL: kit.gate, REALTIME_GATE_KEY: KEYS['my-app'], ...env })
  const portal = await listeningUrl(app)

  const links = new Set<ServerWebSocket<Link>>()
  const network = {
    /** Transports that do not get through. */
    blocked: new Set<string>(),
    /** Handshakes wait for it. */
    hold: undefined as Promise<void> | undefined,
    /** Nothing passes, and nobody is told: a socket that has died in a sleep. */
    isMute: false,
    /** The page may lie in the cache of the browser: to a person who has signed in it goes with `no-store`. */
    isKept: false,
    /** One way, for every frame: a phone on the edge of its network. */
    delayMs: 0,
    connects: [] as Connect[],
    /** Requests by path, those to the portal too. */
    asked: [] as string[],
    /** The answer of the portal to the pass. */
    passStatus: undefined as number | undefined,
    /** Everything about the connection is answered with the page of a foreign network. */
    isCaptive: false,
    /** The same for the pass of a record alone. */
    itemStatus: undefined as number | undefined,
    /** The request for a pass hangs. */
    isPassSilent: false,
    /** The session is read, and its answer waits for it. */
    holdSession: undefined as Promise<void> | undefined,
    /** Reads of the portal fail, and nothing else does. */
    areReadsDown: false,
    /** Centrifugo runs with settings of before streams. */
    hasNoStreams: false,
    /** Sizes of the frames that went to the tab. */
    frames: [] as number[],
    /** What tabs have told of themselves beside their questions for a pass. */
    reports: [] as string[],
    /** The header of the project beside every question for a pass. */
    named: [] as string[],
  }

  const front = Bun.serve<Link>({
    port: 0,
    idleTimeout: 0,
    async fetch(request, server) {
      const url = new URL(request.url)
      network.asked.push(url.pathname)
      if (network.isCaptive && /^\/(?:api\/realtime|connection)\//u.test(url.pathname)) {
        return new Response('<!doctype html><p>Wi-Fi</p>', { headers: { 'content-type': 'text/html' } })
      }
      if (url.pathname === '/api/realtime/token') network.reports.push(request.headers.get(REPORT_HEADER) ?? '')
      if (url.pathname.startsWith('/api/realtime/')) {
        network.named.push(`${url.pathname} ${request.headers.get('x-app-key') ?? ''}`)
        if (network.isPassSilent) return new Promise<Response>(() => {})
        const status = network.passStatus ?? (url.pathname.endsWith('/item') ? network.itemStatus : undefined)
        if (status !== undefined) return Response.json({ message: 'нет' }, { status })
      }
      if (network.areReadsDown && url.pathname.startsWith('/api/read/')) return new Response(null, { status: 503 })
      const isLive = url.pathname.startsWith('/connection/')
      if (isLive && network.blocked.has(url.pathname.split('/')[2]!)) return new Response(null, { status: 403 })
      const target = `${isLive ? kit.url : portal}${url.pathname}${url.search}`
      if (request.headers.get('upgrade') === 'websocket') {
        await network.hold
        const upstream = new WebSocket(target.replace('http', 'ws'))
        const isUpgraded = server.upgrade(request, { data: { upstream, early: [] } })
        return isUpgraded ? undefined : new Response(null, { status: 400 })
      }
      const headers = new Headers(request.headers)
      headers.delete('accept-encoding')
      const answer = await fetch(target, {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'manual',
        signal: request.signal,
      }).catch(() => undefined)
      if (url.pathname === '/api/auth/get-session') await network.holdSession
      if (!answer) return new Response(null, { status: 502 })
      const response = new Response(answer.body, answer)
      if (network.isKept) response.headers.delete('cache-control')
      return response
    },
    websocket: {
      open(socket) {
        links.add(socket)
        const { upstream, early } = socket.data
        upstream.addEventListener('open', () => {
          for (const message of early.splice(0)) upstream.send(message)
        })
        upstream.addEventListener('message', ({ data }) => {
          if (network.isMute) return
          network.frames.push(String(data).length)
          if (network.delayMs > 0) setTimeout(() => socket.send(String(data)), network.delayMs)
          else socket.send(String(data))
        })
        upstream.addEventListener('close', ({ code, reason }) => {
          if (!network.isMute) socket.close(code === 1006 ? 1012 : code, reason)
        })
      },
      message(socket, data) {
        if (network.isMute) return
        const message = String(data)
        for (const line of message.split('\n')) {
          const { id, connect, subscribe } = JSON.parse(line)
          if (connect) network.connects.push({ token: connect.token ?? '', isRecovering: connect.subs !== undefined })
          if (network.hasNoStreams && subscribe?.channel.startsWith('stream:')) {
            socket.send(JSON.stringify({ id, error: { code: 102, message: 'unknown channel' } }))
            return
          }
        }
        const { upstream, early } = socket.data
        const send = (): void => {
          if (upstream.readyState === WebSocket.OPEN) upstream.send(message)
          else early.push(message)
        }
        if (network.delayMs > 0) setTimeout(send, network.delayMs)
        else send()
      },
      close(socket) {
        links.delete(socket)
        socket.data.upstream.close()
      },
    },
  })
  const origin = `http://127.0.0.1:${String(front.port)}`

  async function set(next: Record<string, unknown> = {}): Promise<{ reads: Read[] }> {
    const response = await fetch(`${portal}/api/stand`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(next),
    })
    return await response.json()
  }

  let people = 0
  /** A tab of a person of its own, or of `user`; `null`: nobody has signed in. */
  async function openTab(
    browser: Browser | BrowserContext,
    {
      user,
      path = '/',
      isOn = true,
      isEager = true,
      prepare,
    }: {
      user?: string | null
      path?: string
      /** Waits for the connection. */
      isOn?: boolean
      /** Does not wait for the end of the first screen. */
      isEager?: boolean
      prepare?: (page: Page) => Promise<unknown>
    } = {},
  ) {
    people += 1
    const person = user === undefined ? `p${String(people)}` : user
    const context = 'newContext' in browser ? await browser.newContext() : browser
    if (person !== null) await context.addCookies([{ name: 'user', value: person, url: origin }])
    const page = await context.newPage()
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
      if (!['warning', 'error'].includes(message.type()) || message.location().url.endsWith('/favicon.ico')) return
      problems.push(`${message.text()} ${message.location().url}`)
    })
    if (isEager) {
      await page.addInitScript(() => {
        const { setTimeout: original } = window
        let isFirst = true
        window.setTimeout = ((work: () => void, ms?: number, ...rest: unknown[]) => {
          const isScreen = isFirst && ms === 3000
          if (isScreen) isFirst = false
          return original(work, isScreen ? 0 : ms, ...rest)
        }) as typeof window.setTimeout
      })
    }
    await prepare?.(page)
    await page.goto(`${origin}${path}`)
    if (isOn) await page.waitForFunction(() => Reflect.get(window, 'probe')?.phase() === 'live')
    return { page, context, user: person ?? '', problems }
  }

  async function call<Name extends keyof GateCalls>(name: Name, body: GateCalls[Name]['body']) {
    const answer = await ask(kit, name, body)
    if (answer.status !== 200) throw new Error(`${name}: ${String(answer.status)} ${JSON.stringify(answer.body)}`)
    return answer.body
  }

  /** The file with the machinery of the tab and the SDK, known by a word of `src/realtime/client/ring.ts`. */
  async function machinery(): Promise<string> {
    const assets = join(dir, '.output/public/_nuxt')
    for (const name of await readdir(assets)) {
      if (name.endsWith('.js') && (await Bun.file(join(assets, name)).text()).includes('nuxt-stack:rang:')) return name
    }
    throw new Error('the machinery is in no file')
  }

  return {
    kit,
    dir,
    machinery,
    origin,
    links,
    network,
    set,
    openTab,
    call,
    publish: (to: Circle | readonly Circle[], frame: Frame, age?: number) =>
      call('publish', { messages: [{ to: [to].flat(), frame, age }] }),
    /** Names of the queries the person's tab has read since `from`. */
    async reads(user: string): Promise<Read[]> {
      return (await set()).reads.filter((read) => read.user === user)
    },
    /** With words, as Centrifugo does: the SDK takes a final code without them for a break. */
    cut(code = 1012, reason = 'by the test') {
      for (const link of links) link.close(code, reason)
    },
    async stop() {
      await front.stop(true)
      app.kill()
      await Promise.all([kit.stop(), app.exited])
      await removeFixture(dir)
    },
  }
}

export type Stand = Awaited<ReturnType<typeof startStand>>
