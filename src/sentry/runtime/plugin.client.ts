import type { Event } from '@sentry/core'
import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { ignoreErrors } from '#nuxt-stack/sentry/config'

import { documentUrl } from './utils/foreign-code.ts'
import { attempt } from './utils/log-call.ts'
import { type Noticed, outlet, type Problem } from './utils/outlet.ts'
import { plainEvent, sendPlain, type SessionOutcome } from './utils/plain-event.ts'
import { importQuietly } from './utils/quiet-import.ts'
import { record } from './utils/record.ts'

/* LATE SENTRY. The SDK is the heaviest part of the page's first file, and it is needed only once something has already broken, so it
   is loaded after the first screen. Until then, what is noticed piles up here and is sent through the SDK when it arrives. If the page
   is closed earlier or the SDK chunk never arrives, it is sent without the SDK (plain-event.ts), through the early report sender
   from <head>. */

/** What broke and where. The rest of the stack does not count: one cell of a table is rendered by many roads. */
function faultOf({ message, exception, threads }: Event): string {
  const { type, value, stacktrace } = exception?.values?.at(-1) ?? {}
  const place = (stacktrace ?? threads?.values[0]?.stacktrace)?.frames?.at(-1)
  return JSON.stringify([message, type, value, place])
}

/* How long to wait for the tab to become idle. Where there is no `requestIdleCallback` (Safari), this is just a pause. */
const IDLE_WAIT_MS = 2_000
/* The first ones matter more: the rest are most often their consequence. */
const MAX_NOTICED = 30

function onHook(thrown: unknown): void {
  outlet.take?.({ level: 'error', thrown })
}

export default defineNuxtPlugin((nuxtApp) => {
  /* No sender means the script from <head> decided the document stays silent: a test stand or a disabled route. The decision is made
     once per document; navigation inside the SPA does not change it. */
  const { __nuxtStackSentry: sender } = window
  if (!sender) return

  /* V8 keeps 10 frames, and console wrappers take almost all of them: the call site would not get into the event. */
  Error.stackTraceLimit = 50

  const visited = new Set<string>()
  const documentUrls = (): Set<string> => visited.add(documentUrl(location.href))
  documentUrls()
  useRouter().afterEach(() => {
    documentUrls()
  })

  const stopRecording = record()
  const noticed: Noticed[] = []
  let loading: Promise<void> | undefined
  let isLost = false
  /* One fault may come again and again: every row of a table throws, and Vue tells about each error both by its hook and through the console. The
     copies must not take the places of other errors. */
  const seen = new WeakSet<Error>()
  const said = new Set<string>()
  let isMarked = false
  const outcome: SessionOutcome = { status: 'ok', errors: 0 }

  function flushPlain(): void {
    for (const problem of noticed.splice(0)) sendPlain(problem, sender!)
  }
  /* Release Health wants one mark per page load, and the SDK's own would not know of the errors that left without it. */
  function mark(): void {
    if (!isMarked) sender!.session(outcome)
    isMarked = true
  }
  /* Without a network, what is sent would be lost: we wait for it, and if it does not come, we send on page close. */
  function flushLost(): void {
    if (isLost && navigator.onLine) flushPlain()
  }

  async function loadSdk(): Promise<void> {
    try {
      const { startSdk } = await importQuietly(() => import('./sdk.client.ts'))
      startSdk({ nuxtApp, documentUrls, noticed, isMarked })
      stopRecording()
      isMarked = true
    } catch {
      isLost = true
      flushLost()
    }
  }
  function start(): void {
    loading ??= loadSdk()
  }

  function take(problem: Problem): void {
    if (noticed.length === MAX_NOTICED) return
    const { thrown } = problem
    if (thrown instanceof Error && seen.has(thrown)) return
    const event = plainEvent(problem, { ignoreErrors, documentUrls: documentUrls() })
    if (event === undefined) return
    const fault = faultOf(event)
    if (said.has(fault)) return
    if (said.size === MAX_NOTICED) said.clear()
    said.add(fault)
    if (thrown instanceof Error) seen.add(thrown)
    outcome.errors = 1
    if (problem.mechanism?.handled === false) outcome.status = 'unhandled'
    noticed.push({ ...problem, event: { ...event, timestamp: Date.now() / 1000, request: { url: location.href } } })
    start()
    flushLost()
  }
  outlet.take = (problem) => attempt(() => take(problem))
  nuxtApp.hook('app:error', onHook)
  nuxtApp.hook('vue:error', onHook)

  window.addEventListener('online', flushLost)
  window.addEventListener('pagehide', () => {
    flushPlain()
    mark()
  })
  /* A phone closes a backgrounded tab without warning. */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' || !navigator.onLine || noticed.length === 0) return
    flushPlain()
    mark()
  })
  nuxtApp.hook('app:mounted', () => {
    if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: IDLE_WAIT_MS })
    else setTimeout(start, IDLE_WAIT_MS)
  })
})
