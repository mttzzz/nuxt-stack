/* BETWEEN THE DEVICE AND THE STAND: a proxy that puts a listener into every page, so that code can be run in the page a person would see.
   No debugger of Safari is needed for it. One bridge per device: which page is whose needs no guessing then. */
import { setTimeout as delay } from 'node:timers/promises'

import { REFUSAL } from '../inspect/window.ts'

/** What a sign-in has left, as Playwright's `storageState` gives it. */
export interface Visitor {
  cookies: readonly { name: string; value: string; path: string; httpOnly: boolean }[]
  /** `localStorage` of the stand. */
  storage: readonly { name: string; value: string }[]
}

/** The page that listens now. */
export interface LivePage {
  id: string
  /** Its address in the portal. */
  path: string
  isInstalled: boolean
}

interface Job {
  id: number
  code: string
}
interface Listener extends LivePage {
  isVisible: boolean
  seenAt: number
  wake?: ((job: Job | undefined) => void) | undefined
}

export interface Bridge {
  port: number
  /** Whom the next page opened by `enter` is for. */
  visitor: Visitor
  /** From now on writes are refused, as in the other walk. */
  isHeld: boolean
  /** What the device has asked for so far, for a page that does not open: has it asked at all? */
  asked: () => { count: number; last: string }
  /** Nothing of the stand is being waited for. */
  isQuiet: () => boolean
  /** The page a person sees, if it listens. */
  page: () => LivePage | undefined
  /** The address of the page that spoke last. */
  path: () => string
  /** Runs code in the page that is seen; its value is that of `return`. */
  run: <T>(code: string) => Promise<T>
  close: () => Promise<void>
}

const OURS = '/__inspect'
/** Opens the portal as `visitor`: `?to=/orders`. */
export const ENTER = `${OURS}/enter`
/** A page of one colour with one field, and the one that becomes the app: where the page lies on the screen and where the keyboard begins.
 *  At the root: an app without a manifest shows what is not under its first address in a browser of its own. */
export const RULER = '/?nuxt-stack-ruler'
export const RULER_COLOR = '#ff00ff'

/** A page asks for work this long, then asks again; one that has not asked for longer is gone. */
const POLL_MS = 8_000
const ANSWER_MS = 20_000
/** A page that has gone elsewhere says so to nobody: the next one asks for work instead. */
export const GONE = 'the page has gone'

/* Runs in the page, as text. */
function listen(ours: string): void {
  const id = Math.random().toString(36).slice(2)
  const send = globalThis.fetch.bind(globalThis)
  const post = (path: string, body: unknown): Promise<Response> =>
    send(`${ours}/${path}`, { method: 'POST', body: JSON.stringify(body) })
  const later = setTimeout.bind(globalThis)
  /* iOS shows a file that is saved instead of the app, over the whole screen, and the page stops to listen: nothing is saved here. */
  const { click, dispatchEvent } = HTMLElement.prototype
  Object.assign(HTMLAnchorElement.prototype, {
    click(this: HTMLAnchorElement): void {
      if (!this.hasAttribute('download')) click.call(this)
    },
    dispatchEvent(this: HTMLAnchorElement, event: Event): boolean {
      return (event.type === 'click' && this.hasAttribute('download')) || dispatchEvent.call(this, event)
    },
  })
  /* A question of the system lies over the page and takes every press that is meant for it. */
  if ('Notification' in globalThis)
    Notification.requestPermission = (): Promise<NotificationPermission> => Promise.resolve('denied')
  document.addEventListener(
    'click',
    (event) => {
      if (event.target instanceof Element && event.target.closest('a[download]')) event.preventDefault()
    },
    true,
  )
  const next = async (): Promise<void> => {
    try {
      const response = await post('next', {
        id,
        path: location.pathname + location.search,
        isInstalled: matchMedia('(display-mode: standalone)').matches || Reflect.get(navigator, 'standalone') === true,
        isVisible: document.visibilityState === 'visible',
      })
      if (response.status === 200) {
        const { id: job, code }: Job = await response.json()
        let answer: object
        try {
          // eslint-disable-next-line no-eval
          answer = { value: await (0, eval)(`(async () => { ${code} })()`) }
        } catch (error) {
          answer = { error: String(error) }
        }
        await post('answer', { job, path: location.pathname + location.search, ...answer })
      }
      void next()
    } catch {
      later(() => void next(), 300)
    }
  }
  /* A page brought back is another one for the person, and the same for us. */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void post('seen', { id })
  })
  void next()
}

const HTML = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
const script = (code: string): string => `<script>${code.replaceAll('</script', String.raw`<\/script`)}</script>`

/** What of the head of the portal iOS looks at when its page is added to the Home Screen. */
const APP_TAGS =
  /<link[^>]+rel="?(?:manifest|apple-touch-icon)\b[^>]*>|<meta[^>]+name="?(?:apple-mobile|mobile-web-app|application-name)[^>]*>|<title>[^<]*<\/title>/gu

/* An app is found on the Home Screen by its name, and a portal without a manifest and a title would have none. */
const rulerPage = (
  head: string,
): string => `<!doctype html><html><head>${head}${/<title>[^<]/u.test(head) ? '' : '<title>Inspect</title>'}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1">
<style>html,body{margin:0;height:100%;overflow:hidden;background:${RULER_COLOR}}
input{position:fixed;top:12px;left:25%;width:50%;height:40px;border:0;outline:0;border-radius:0;appearance:none;font-size:16px;background:${RULER_COLOR};color:${RULER_COLOR};caret-color:transparent}</style>
</head><body><input autocomplete="off"><script>addEventListener('pointerdown', ({ clientX, clientY }) => (window.tapped = [clientX, clientY]))</script></body></html>`

/** The page that signs in: cookies of whoever was here before go, the new ones come with the answer. */
function enter(request: Request, { cookies, storage }: Visitor): Response {
  const headers = new Headers(HTML)
  const before = request.headers.get('cookie')?.split(/;\s*/u) ?? []
  for (const pair of before) headers.append('set-cookie', `${pair.split('=')[0]!}=; Path=/; Max-Age=0`)
  for (const { name, value, path, httpOnly } of cookies)
    headers.append('set-cookie', `${name}=${value}; Path=${path}; Max-Age=86400${httpOnly ? '; HttpOnly' : ''}`)
  const to = new URL(request.url).searchParams.get('to') ?? '/'
  const code = `localStorage.clear()
for (const { name, value } of ${JSON.stringify(storage)}) localStorage.setItem(name, value)
location.replace(${JSON.stringify(to)})`
  return new Response(`<!doctype html><title>…</title>${script(code)}`, { headers })
}

interface Pipe {
  address: string
  protocol: string | null
  up?: WebSocket
  early: (string | ArrayBuffer)[]
}

/** `target`: the stand. `code` runs at the start of every page. */
export function openBridge({ target, code }: { target: string; code: string }): Bridge {
  const { origin, host } = new URL(target)
  const listeners = new Map<string, Listener>()
  const waiting = new Map<number, { page: string; settle: (answer: { value?: unknown; error?: string }) => void }>()
  const asked = { count: 0, last: '' }
  const injected = script(`${code};(${listen.toString()})(${JSON.stringify(OURS)})`)
  let jobs = 0
  let lastPath = ''
  let inFlight = 0

  const current = (): Listener | undefined =>
    [...listeners.values()]
      .filter(({ isVisible, seenAt, wake }) => isVisible && (wake !== undefined || Date.now() - seenAt < 1_000))
      .toSorted((a, b) => b.seenAt - a.seenAt)[0]

  const bridge: Omit<Bridge, 'port' | 'close'> = {
    visitor: { cookies: [], storage: [] },
    isHeld: false,
    asked: () => ({ ...asked }),
    isQuiet: () => inFlight === 0,
    page: () => {
      const page = current()
      return page && { id: page.id, path: page.path, isInstalled: page.isInstalled }
    },
    path: () => lastPath,
    async run<T>(source: string): Promise<T> {
      const deadline = Date.now() + ANSWER_MS
      let page = current()
      while (page?.wake === undefined) {
        if (Date.now() > deadline) throw new Error('страница на устройстве не отвечает')
        await delay(20)
        page = current()
      }
      jobs += 1
      const id = jobs
      const { promise, resolve } = Promise.withResolvers<{ value?: unknown; error?: string }>()
      waiting.set(id, { page: page.id, settle: resolve })
      const timer = setTimeout(resolve, ANSWER_MS, { error: `страница не ответила за ${String(ANSWER_MS / 1_000)} с` })
      const { wake } = page
      page.wake = undefined
      wake({ id, code: source })
      const { value, error } = await promise
      clearTimeout(timer)
      waiting.delete(id)
      if (error !== undefined) throw new Error(error)
      return value as T
    },
  }

  async function next(request: Request): Promise<Response> {
    const { id, path, isInstalled, isVisible }: Omit<Listener, 'seenAt' | 'wake'> = await request.json()
    const isNew = !listeners.has(id)
    const listener: Listener = { id, path, isInstalled, isVisible, seenAt: Date.now() }
    listeners.set(id, listener)
    if (isVisible) lastPath = path
    /* Its document has taken the place of the one that was asked. */
    if (isNew && isVisible) for (const job of waiting.values()) if (job.page !== id) job.settle({ error: GONE })
    const { promise, resolve } = Promise.withResolvers<Job | undefined>()
    listener.wake = resolve
    const timer = setTimeout(resolve, POLL_MS, undefined)
    request.signal.addEventListener('abort', () => {
      resolve(undefined)
      if (listeners.get(id) === listener) listeners.delete(id)
    })
    const job = await promise
    clearTimeout(timer)
    listener.wake = undefined
    listener.seenAt = Date.now()
    return job === undefined ? new Response(null, { status: 204 }) : Response.json(job)
  }

  async function pass(request: Request, { pathname, search }: URL): Promise<Response> {
    /* A pass to the live messages: the walk reads what it opens, and nobody tells it to read again. */
    if (pathname === '/api/realtime/token' || pathname === '/api/sentry-tunnel')
      return new Response(null, { status: 204 })
    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(request.method)
    if (bridge.isHeld && !isRead && pathname.startsWith('/api/')) {
      return new Response(REFUSAL.body, { status: REFUSAL.status, headers: { 'content-type': REFUSAL.contentType } })
    }
    const headers = new Headers(request.headers)
    headers.set('host', host)
    headers.delete('accept-encoding')
    if (headers.has('origin')) headers.set('origin', origin)
    const referer = headers.get('referer')
    if (referer !== null) headers.set('referer', referer.replace(/^https?:\/\/[^/]+/u, origin))
    const response = await fetch(`${origin}${pathname}${search}`, {
      method: request.method,
      headers,
      ...(!isRead && { body: request.body }),
      redirect: 'manual',
    })
    const answered = new Headers(response.headers)
    for (const name of ['content-security-policy', 'content-encoding', 'content-length', 'strict-transport-security'])
      answered.delete(name)
    const location = answered.get('location')
    if (location?.startsWith(origin)) answered.set('location', location.slice(origin.length) || '/')
    const { status } = response
    if (!(answered.get('content-type') ?? '').includes('text/html'))
      return new Response(response.body, { status, headers: answered })
    const html = await response.text()
    return new Response(
      html.replace(/<head[^>]*>/u, (head) => head + injected),
      { status, headers: answered },
    )
  }

  const server = Bun.serve<Pipe>({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request, self) {
      const url = new URL(request.url)
      const { pathname, search } = url
      if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        const address = `${origin.replace('http', 'ws')}${pathname}${search}`
        const data: Pipe = { address, protocol: request.headers.get('sec-websocket-protocol'), early: [] }
        return self.upgrade(request, { data }) ? undefined : new Response(null, { status: 426 })
      }
      if (!pathname.startsWith(OURS)) {
        asked.count += 1
        asked.last = pathname
      }
      if (pathname === `${OURS}/next`) return next(request)
      if (pathname === `${OURS}/seen`) {
        const { id }: { id: string } = await request.json()
        const listener = listeners.get(id)
        if (listener) Object.assign(listener, { isVisible: true, seenAt: Date.now() })
        return new Response(null, { status: 204 })
      }
      if (pathname === `${OURS}/answer`) {
        const { job, path, ...answer }: { job: number; path: string; value?: unknown; error?: string } =
          await request.json()
        lastPath = path
        waiting.get(job)?.settle(answer)
        return new Response(null, { status: 204 })
      }
      if (pathname === ENTER) return enter(request, bridge.visitor)
      if (`${pathname}${search}` === RULER) {
        /* It is the page the app is made of, so it says of itself what the portal does. */
        const portal = await fetch(origin).then(
          (response) => response.text(),
          () => '',
        )
        return new Response(rulerPage(injected + (portal.match(APP_TAGS) ?? []).join('')), { headers: HTML })
      }
      /* A stream of events never ends. */
      const isEndless = (request.headers.get('accept') ?? '').includes('text/event-stream')
      if (!isEndless) inFlight += 1
      try {
        return await pass(request, url)
      } catch {
        return new Response(null, { status: 502 })
      } finally {
        if (!isEndless) inFlight -= 1
      }
    },
    websocket: {
      open(socket) {
        const { address, protocol, early } = socket.data
        /* The stand sees its own address, or it may refuse. */
        const options: Bun.WebSocketOptions = { headers: { origin }, ...(protocol !== null && { protocol }) }
        const up = new WebSocket(address, options as never)
        up.binaryType = 'arraybuffer'
        up.addEventListener('open', () => {
          for (const message of early.splice(0)) up.send(message)
        })
        up.addEventListener('message', ({ data }: MessageEvent<string | ArrayBuffer>) => void socket.send(data))
        for (const end of ['close', 'error']) up.addEventListener(end, () => socket.close())
        socket.data.up = up
      },
      message(socket, message) {
        const { up, early } = socket.data
        const sent = typeof message === 'string' ? message : new Uint8Array(message).buffer
        if (up?.readyState === WebSocket.OPEN) up.send(sent)
        else early.push(sent)
      },
      close: (socket) => socket.data.up?.close(),
    },
  })

  return Object.assign(bridge, { port: server.port!, close: () => server.stop(true) })
}
