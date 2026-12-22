/* ЖИВОЕ СОЕДИНЕНИЕ, БРАУЗЕР: переподключение, пинг и жизнь вместе со страницей. Только Vue; на сервере молчит. */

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
  /** Путь сокета — тот же, что в `stack.server.websocket`, вместе с `app.baseURL`. */
  path?: `/${string}`
  /** Есть кого подключать: обычно «сессия есть». `false` закрывает сокет. */
  enabled: MaybeRefOrGetter<boolean>
  /** Параметры адреса; изменились — новое соединение. */
  query?: MaybeRefOrGetter<Record<string, string> | undefined>
  onMessage: (data: string) => void
  /** Соединение поднято после перерыва, раньше первого кадра: кадры за это время потеряны. */
  onReconnect?: () => unknown
  /** Сервер не пустил (сокет так и не открылся) или выгнал кодом 4401/4403: перечитайте сессию. */
  onRefused: () => unknown
}

/* С секундой на ответ фоновая вкладка и медленная сеть рвали соединение сами: половина сокетов жила меньше минуты. */
const PING_MS = 30_000
const PONG_MS = 10_000
const MAX_DELAY_MS = 30_000
/* Счётчик попыток сбрасывает только соединение, прожившее столько: иначе сервер, что пускает и тут же рвёт, долбили бы раз в секунду. */
const STABLE_MS = 30_000
const REFUSAL_CODES: ReadonlySet<number> = new Set([4401, 4403])
/* Пауза после них по прежнему адресу. Совсем не стучаться нельзя: не дойди перечитывание сессии, вкладка так и не узнала бы, что вышла. */
const REFUSED_DELAY_MS = 60_000

function address(path: string, query: Record<string, string> | undefined): string {
  const url = new URL(path, globalThis.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value)
  return url.href
}

/** Один сокет на область вызова (`app.vue`, компонент): закрывается вместе с ней. */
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
  /* Обработчики текущего сокета. */
  let wired: AbortController | undefined
  let retry: number | undefined
  let ping: number | undefined
  let deadline: number | undefined
  let openedAt: number | undefined
  let attempt = 0
  /* Пауза после сбоя переживает выключение и включение: стор сессии, моргающий на перечитывании, не должен сбивать её в ноль. */
  let notBefore = 0
  let isRefused = false
  let isAway = false
  let hasGap = false

  /* Отвязывает обработчики до `close`: закрытое нами не зовёт ни `onRefused`, ни переподключение. */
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
    /* Рукопожатие, прерванное уходом со страницы, — не отказ сервера. */
    if (isAway) return
    const isKicked = REFUSAL_CODES.has(code)
    isRefused ||= isKicked
    const delay = isRefused ? REFUSED_DELAY_MS : Math.min(1000 * 2 ** attempt, MAX_DELAY_MS)
    attempt += 1
    notBefore = Date.now() + delay * (0.5 + Math.random() * 0.5)
    schedule()
    /* Статус отказа браузер не показывает: 401 неотличим от обрыва, и решает перечитанная сессия. Последним: бросок здесь не
       должен остановить переподключение. */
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
        /* Любой кадр — признак жизни; снимаем срок до вызова проекта, чтобы его бросок не порвал соединение. */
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
      /* Новый адрес — новая сессия: долгая пауза после отказа к ней не относится. */
      if (isRefused) notBefore = 0
      isRefused = false
      schedule()
    },
    { immediate: true },
  )

  /* УХОД СО СТРАНИЦЫ И ЗАМОРОЗКА. Живой сокет замершей страницы браузер рвёт сам, с ошибкой в консоли: закрываем и поднимаем своими
     руками. Незавершённое рукопожатие не трогаем: закрывать ещё нечего. `beforeunload` не слушаем: он приходит и на скачивание. */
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
