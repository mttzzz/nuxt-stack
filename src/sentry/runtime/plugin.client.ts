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
  let last: string | undefined
  let isMarked = false
  const outcome: SessionOutcome = { status: 'ok', errors: 0 }

  function flushPlain(): void {
    for (const problem of noticed.splice(0)) sendPlain(problem, sender!)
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
    const event = plainEvent(problem, { ignoreErrors, documentUrls: documentUrls() })
    /* Такое же подряд — не событие, как и у SDK: опрос, который падает раз в минуту, слал бы их без конца. */
    const text = JSON.stringify(event)
    if (event === undefined || text === last) return
    last = text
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
    /* Отметку Release Health ставит SDK. Не дождались его — ставим сами: она одна на загрузку страницы. */
    if (!isMarked) sender.session(outcome)
    isMarked = true
  })
  /* Свёрнутую вкладку телефон закрывает без предупреждения. */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && navigator.onLine) flushPlain()
  })
  nuxtApp.hook('app:mounted', () => {
    if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: IDLE_WAIT_MS })
    else setTimeout(start, IDLE_WAIT_MS)
  })
})
