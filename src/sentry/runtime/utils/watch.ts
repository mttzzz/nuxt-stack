import type { Breadcrumb } from '@sentry/core'

import { failedRequests } from './browser-event.ts'
import { attempt, lineOf, siteOf } from './log-call.ts'
import { outlet, type Problem } from './outlet.ts'
import { elementPath, nameOf } from './plain-data.ts'

/* WHAT HAPPENS ON THE PAGE without anybody telling: failures nobody caught, lines of the console, and as breadcrumbs also requests, navigation,
   clicks and typing. */

export interface Watcher {
  take: (problem: Problem) => void
  note: (breadcrumb: Breadcrumb) => void
  /** The page has another address. */
  moved: () => void
}

/* One click counts once: the browser tells of a double one three times. */
const SAME_ACTION_MS = 1000

/* As the Sentry SDK joins them: titles must stay the same. */
const isPrinted = (arg: unknown): boolean =>
  arg === null || arg instanceof Error || !['object', 'function'].includes(typeof arg)
const textOf = (args: readonly unknown[]): string =>
  args.map((arg) => attempt(() => (isPrinted(arg) ? String(arg) : undefined)) ?? nameOf(arg)).join(' ')

const levelOf = (status: number): Breadcrumb['level'] => {
  if (status >= 500) return 'error'
  return status >= 400 ? 'warning' : undefined
}

type Around = (call: () => unknown, args: unknown[], self: unknown) => unknown

/* A Proxy, not a function: code that looks whether a method is native still sees that it is. */
function wrap(owner: object, name: string, around: Around): void {
  const native: unknown = Reflect.get(owner, name)
  if (typeof native !== 'function') return
  Reflect.set(
    owner,
    name,
    new Proxy(native, { apply: (target, self, args) => around(() => Reflect.apply(target, self, args), args, self) }),
  )
}

function watchFailures({ take }: Watcher): void {
  window.addEventListener('error', ({ message, filename, lineno, colno, error }) => {
    take({
      level: 'error',
      mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
      thrown: error || message,
      frame: { filename: filename || location.href, lineno, colno, function: '?', in_app: true },
    })
  })
  window.addEventListener('unhandledrejection', ({ reason }) => {
    take({
      level: 'error',
      mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false },
      thrown: reason,
    })
  })
}

const LEVELS = { debug: 'debug', info: 'info', log: 'log', trace: 'log', warn: 'warning', error: 'error' } as const

function watchConsole({ take, note }: Watcher): void {
  const { warn, error } = console
  const natives = { warn, error }
  outlet.print = (method, args) => {
    natives[method].apply(console, args)
  }
  for (const method of ['debug', 'info', 'log', 'trace', 'warn', 'error'] as const) {
    const native = console[method]
    const level = LEVELS[method]
    /* Not `wrap`: the stack of a line starts at whoever called this very function. */
    console[method] = function write(...args: unknown[]): void {
      const message = textOf(args)
      note({ category: 'console', level, message, data: { arguments: args, logger: 'console' } })
      if (level === 'warning' || level === 'error') {
        const problem = {
          level,
          mechanism: { type: 'auto.core.capture_console', handled: true },
          ...lineOf(write, message, args),
        } as const
        /* Vue prints an error a moment before Nuxt calls its hook, and only the hook names the component. */
        if (problem.thrown === undefined) take(problem)
        else queueMicrotask(() => take(problem))
      }
      native.apply(console, args)
    }
  }
}

function watchRequests({ note }: Watcher): void {
  async function apply(native: typeof fetch, self: unknown, args: Parameters<typeof fetch>): Promise<Response> {
    const site = siteOf(apply)
    const data = attempt(() => {
      const [input, init] = args
      const { url, method } = input instanceof Request ? input : { url: String(input), method: 'GET' }
      return { url, method: (init?.method ?? method).toUpperCase() }
    })
    const told = { category: 'fetch', type: 'http' }
    try {
      const response: Response = await Reflect.apply(native, self, args)
      const { status } = response
      note({ ...told, level: levelOf(status), data: { ...data, status_code: status } })
      return response
    } catch (error) {
      note({ ...told, level: 'error', data })
      const url = attempt(() => new URL(data!.url, location.href))
      if (error instanceof TypeError && url) {
        failedRequests.set(error, { host: url.host, address: url.origin + url.pathname, site })
      }
      throw error
    }
  }
  window.fetch = new Proxy(window.fetch, { apply })
  wrap(XMLHttpRequest.prototype, 'open', (call, [method, url], request) => {
    attempt(() => {
      if (!(request instanceof XMLHttpRequest)) return
      const data = { method: String(method).toUpperCase(), url: String(url) }
      /* Not `load`: the application's own handler may throw, and the breadcrumb must be there before it. */
      request.addEventListener('readystatechange', function look() {
        const { readyState, status } = request
        if (readyState !== XMLHttpRequest.DONE) return
        request.removeEventListener('readystatechange', look)
        note({ category: 'xhr', type: 'http', level: levelOf(status), data: { ...data, status_code: status } })
      })
    })
    return call()
  })
}

const pathOf = (address: string): string => address.replace(location.origin, '')

function watchAddress({ note, moved }: Watcher): void {
  let at = location.href
  function look(): void {
    const { href } = location
    if (href === at) return
    note({ category: 'navigation', data: { from: pathOf(at), to: pathOf(href) } })
    at = href
    moved()
  }
  for (const method of ['pushState', 'replaceState']) {
    wrap(history, method, (call) => {
      call()
      look()
    })
  }
  window.addEventListener('popstate', look)
}

function watchActions({ note }: Watcher): void {
  let last: { type: string; target: EventTarget | null } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function act({ type, target }: Event): void {
    const isTyping = type === 'keypress'
    if (!(target instanceof Element)) return
    if (isTyping && !target.matches('input, textarea, [contenteditable], [contenteditable] *')) return
    if (last?.type !== type || last.target !== target) {
      note({ category: isTyping ? 'ui.input' : 'ui.click', message: elementPath(target) })
    }
    last = { type, target }
    clearTimeout(timer)
    timer = setTimeout(() => (last = undefined), SAME_ACTION_MS)
  }
  /* On the way down: a component may stop the event on its way up. */
  for (const type of ['click', 'keypress']) document.addEventListener(type, act, { capture: true, passive: true })
}

/** Starts with the page and never ends: someone else may wrap over the wrappers, and one cannot be pulled out of the middle. */
export function watch(watcher: Watcher): void {
  watchFailures(watcher)
  watchConsole(watcher)
  watchRequests(watcher)
  watchAddress(watcher)
  watchActions(watcher)
}
