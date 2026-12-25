import type { Event } from '@sentry/core'
import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { ignoreErrors } from '#nuxt-stack/sentry/config'

import { documentUrl } from './utils/foreign-code.ts'
import { attempt } from './utils/log-call.ts'
import { type Noticed, outlet, type Problem } from './utils/outlet.ts'
import { plainEvent, sendPlain, type SessionOutcome } from './utils/plain-event.ts'
import { importQuietly } from './utils/quiet-import.ts'
import { record } from './utils/record.ts'

/* ПОЗДНИЙ SENTRY. SDK — самая тяжёлая часть первого файла страницы, а нужен он, когда что-то уже сломалось, поэтому грузится после первого
   экрана. До него замеченное копится здесь и уходит через SDK, когда тот придёт. Закроют страницу раньше или чанк SDK не дойдёт — уйдёт
   без него (plain-event.ts), через отправку раннего отчёта из <head>. */

/** What broke and where. The rest of the stack does not count: one cell of a table is rendered by many roads. */
function faultOf({ message, exception, threads }: Event): string {
  const { type, value, stacktrace } = exception?.values?.at(-1) ?? {}
  const place = (stacktrace ?? threads?.values[0]?.stacktrace)?.frames?.at(-1)
  return JSON.stringify([message, type, value, place])
}

/* Сколько ждать, пока вкладка освободится. Где `requestIdleCallback` нет (Safari), это просто пауза. */
const IDLE_WAIT_MS = 2_000
/* Первые важнее: остальные чаще всего их следствие. */
const MAX_NOTICED = 30

function onHook(thrown: unknown): void {
  outlet.take?.({ level: 'error', thrown })
}

export default defineNuxtPlugin((nuxtApp) => {
  /* Нет отправки — скрипт из <head> решил, что документ молчит: тестовый стенд или отключённый маршрут. Решение одно на документ, переход
     внутри SPA его не меняет. */
  const { __nuxtStackSentry: sender } = window
  if (!sender) return

  /* V8 хранит 10 кадров, и почти все занимает обвязка консоли: место вызова в событие не попало бы. */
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
  /* Без сети отправленное пропало бы: ждём её, а не дождались — отправляем при закрытии страницы. */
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
  /* Свёрнутую вкладку телефон закрывает без предупреждения. */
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
