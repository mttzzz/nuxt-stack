/* LIVE CONNECTION, BROWSER: reconnect, ping and a lifetime tied to the page. Vue only; does nothing on the server. */

import {
  getCurrentScope,
  type MaybeRefOrGetter,
  onScopeDispose,
  readonly,
  type Ref,
  shallowRef,
  toValue,
  watch,
} from 'vue'

import { PING, PONG } from './protocol.ts'

export interface LiveSocketClientOptions {
  /** Socket path: the same as in `stack.server.websocket`, including `app.baseURL`. */
  path?: `/${string}`
  /** There is someone to connect: usually "there is a session". `false` closes the socket. */
  enabled: MaybeRefOrGetter<boolean>
  /** URL parameters; when they change, a new connection is made. */
  query?: MaybeRefOrGetter<Record<string, string> | undefined>
  onMessage: (data: string) => void
  /** The connection is up after a break, called before the first frame: frames from that time are lost. */
  onReconnect?: () => unknown
  /** The server refused (the socket never opened) or kicked out with code 4401/4403: re-read the session. */
  onRefused: () => unknown
}

/* With one second to reply, a background tab and a slow network broke the connection on their own:
 * half of the sockets lived less than a minute. */
const PING_MS = 30_000
const PONG_MS = 10_000
const MAX_DELAY_MS = 30_000
/* Only a connection that lasted this long resets the attempt counter: otherwise a server that lets us in and
   immediately drops us would be hammered once a second. */
const STABLE_MS = 30_000
const REFUSAL_CODES: ReadonlySet<number> = new Set([4401, 4403])
/* The pause after them when the address is unchanged. Not knocking at all is not an option: if the session
   re-read did not get through, the tab would never learn that it had been logged out. */
const REFUSED_DELAY_MS = 60_000

function address(path: string, query: Record<string, string> | undefined): string {
  const url = new URL(path, globalThis.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value)
  return url.href
}

/** One socket per calling scope (`app.vue`, a component): closed together with it. */
export function useLiveSocket({
  path = '/api/ws',
  enabled,
  query,
  onMessage,
  onReconnect,
  onRefused,
}: LiveSocketClientOptions): { isConnected: Readonly<Ref<boolean>> } {
  const isConnected = shallowRef(false)
  if (typeof window === 'undefined') return { isConnected: readonly(isConnected) }

  let url: string | undefined
  let socket: WebSocket | undefined
  /* Handlers of the current socket. */
  let wired: AbortController | undefined
  let retry: number | undefined
  let ping: number | undefined
  let deadline: number | undefined
  let openedAt: number | undefined
  let attempt = 0
  /* The pause after a failure survives disabling and enabling: a session store that flickers during a re-read
     must not reset it to zero. */
  let notBefore = 0
  let isRefused = false
  let isAway = false
  let hasGap = false

  /* Detaches the handlers before `close`: what we close ourselves calls neither `onRefused` nor a reconnect. */
  function release(): void {
    clearTimeout(retry)
    clearTimeout(deadline)
    clearInterval(ping)
    retry = undefined
    deadline = undefined
    openedAt = undefined
    const current = socket
    if (current === undefined) return
    socket = undefined
    hasGap = true
    isConnected.value = false
    wired?.abort()
    current.close(1000)
  }

  function schedule(): void {
    if (url === undefined || isAway || socket !== undefined || retry !== undefined) return
    retry = window.setTimeout(connect, Math.max(0, notBefore - Date.now()))
  }

  function ended(code: number): void {
    const wasOpen = openedAt !== undefined
    if (openedAt !== undefined && Date.now() - openedAt >= STABLE_MS) attempt = 0
    release()
    /* A handshake interrupted by leaving the page is not a refusal by the server. */
    if (isAway) return
    const isKicked = REFUSAL_CODES.has(code)
    isRefused ||= isKicked
    const delay = isRefused ? REFUSED_DELAY_MS : Math.min(1000 * 2 ** attempt, MAX_DELAY_MS)
    attempt += 1
    notBefore = Date.now() + delay * (0.5 + Math.random() * 0.5)
    schedule()
    /* The browser does not show the refusal status: a 401 is indistinguishable from a dropped connection, and the
       re-read session decides. Last: a throw here must not stop the reconnect. */
    if (!wasOpen || isKicked) onRefused()
  }

  function connect(): void {
    retry = undefined
    const opened = new WebSocket(url!)
    const { signal } = (wired = new AbortController())
    socket = opened
    const onOpen = (): void => {
      if (isAway) {
        release()
        return
      }
      openedAt = Date.now()
      isRefused = false
      ping = window.setInterval(() => {
        opened.send(PING)
        deadline ??= window.setTimeout(() => {
          ended(1006)
        }, PONG_MS)
      }, PING_MS)
      isConnected.value = true
      if (hasGap) {
        hasGap = false
        onReconnect?.()
      }
    }
    opened.addEventListener('open', onOpen, { signal })
    opened.addEventListener(
      'message',
      ({ data }) => {
        /* Any frame is a sign of life; clear the deadline before calling the project's code, so that its throw does
           not break the connection. */
        clearTimeout(deadline)
        deadline = undefined
        if (data !== PONG) onMessage(String(data))
      },
      { signal },
    )
    opened.addEventListener(
      'close',
      ({ code }) => {
        ended(code)
      },
      { signal },
    )
  }

  watch(
    () => (toValue(enabled) ? address(path, toValue(query)) : undefined),
    (next) => {
      release()
      url = next
      /* A new address is a new session: the long pause after a refusal does not apply to it. */
      if (isRefused) notBefore = 0
      isRefused = false
      schedule()
    },
    { immediate: true },
  )

  /* LEAVING THE PAGE AND FREEZING. The browser itself drops the live socket of a frozen page, with an error in the
     console: we close and bring it back up ourselves. An unfinished handshake is left alone: there is nothing to
     close yet. We do not listen to `beforeunload`: it also fires on a download. */
  function leave(): void {
    isAway = true
    if (socket?.readyState !== WebSocket.CONNECTING) release()
  }
  function comeBack(): void {
    isAway = false
    schedule()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  window.addEventListener('pagehide', leave, { signal })
  window.addEventListener(
    'pageshow',
    ({ persisted }) => {
      if (persisted) comeBack()
    },
    { signal },
  )
  document.addEventListener('freeze', leave, { signal })
  document.addEventListener('resume', comeBack, { signal })

  if (getCurrentScope() !== undefined) {
    onScopeDispose(() => {
      listeners.abort()
      release()
    })
  }

  return { isConnected: readonly(isConnected) }
}
