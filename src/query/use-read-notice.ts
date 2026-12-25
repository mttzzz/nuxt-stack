import { type QueryClient, VUE_QUERY_CLIENT } from '@tanstack/vue-query'
import { getCurrentInstance, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { directReads } from '../errors/direct-reads.ts'
import { isWaiting, type ReadTrouble, readTrouble } from './trouble.ts'

/* Страница успевает сказать о сбое сама, а полоска — заметить, что чтение ожило. Часы идут, только пока есть чтение упавшее или без ответа. */
const LOOK_MS = 1000

/* Сервер ожил, а запросу об этом не скажет никто: у данных без срока свежести повторить упавшее чтение некому. Пауза растёт вдвое. */
const AGAIN_MS = 30_000
const MAX_AGAIN_MS = 5 * 60_000
/* Вкладку переключают и по нескольку раз подряд. */
const MIN_GAP_MS = 5000
/* Сервер молчит и на повтор: кнопку отпускаем, спросить можно ещё раз. */
const MAX_RETRY_MS = 10_000

/* Шапок на странице бывает две (список и карточка), а сбой один: говорит первая из видимых. */
const hosts = new Set<() => boolean>()

function timeOf(at: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === new Date().toDateString()) return time
  return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${time}`
}

function titleOf({ staleSince, isPartial, isSlow }: ReadTrouble): string {
  if (isSlow) return navigator.onLine ? 'Сервер отвечает дольше обычного' : 'Не удалось загрузить данные'
  if (staleSince !== undefined) return `Данные не обновляются с ${timeOf(staleSince)}`
  return isPartial ? 'Часть данных не загрузилась' : 'Не удалось загрузить данные'
}

function detailOf({ staleSince, isSlow }: ReadTrouble): string | undefined {
  if (!navigator.onLine) return 'Нет сети. Загрузим сами, когда она появится.'
  if (isSlow) return 'Ждём. Можно спросить ещё раз.'
  return staleSince === undefined ? 'Это не значит, что их нет. Попробуем ещё раз сами.' : undefined
}

/** Что сказать полоске `notice.vue` и что делает её кнопка. */
export function useReadNotice() {
  const client = inject<QueryClient | undefined>(VUE_QUERY_CLIENT, undefined)
  const instance = getCurrentInstance()
  const words = ref<{ title: string; detail: string | undefined; color: 'error' | 'warning' }>()
  const isRetrying = ref(false)

  let trouble: ReadTrouble | undefined
  let looking: ReturnType<typeof setTimeout> | undefined
  let waiting: ReturnType<typeof setTimeout> | undefined
  let pause = AGAIN_MS
  let readAt = 0
  const listeners = new AbortController()

  function isVisible(): boolean {
    const element: unknown = instance?.proxy?.$el
    return element instanceof Node && (element.parentElement?.getClientRects().length ?? 0) > 0
  }

  function hush(): void {
    words.value = undefined
    clearTimeout(waiting)
    waiting = undefined
    pause = AGAIN_MS
  }

  function look(): void {
    clearTimeout(looking)
    looking = undefined
    if (client === undefined || listeners.signal.aborted) return
    trouble = readTrouble(client, trouble)
    if (trouble !== undefined || isWaiting(client)) lookLater()
    if (trouble === undefined) {
      hush()
      return
    }
    if ([...hosts].find((isShown) => isShown()) !== isVisible) {
      hush()
      return
    }
    /* Долго — ещё не сбой. */
    const color = trouble.isSlow && navigator.onLine ? 'warning' : 'error'
    words.value = { title: titleOf(trouble), detail: detailOf(trouble), color }
    /* Долгое чтение сами не прерываем: отчёт на полминуты не закончился бы никогда. */
    if (trouble.isSlow) return
    /* Упало у всех сразу: разброс не даст всем вкладкам спросить в одну секунду. */
    waiting ??= setTimeout(() => void again(), pause * (0.8 + Math.random() * 0.4))
  }
  function lookLater(): void {
    looking ??= setTimeout(look, LOOK_MS)
  }

  /** `isAsked` — попросил человек или вернулась сеть: идущие запросы обрываем и спрашиваем заново. Сами спрашиваем только упавшее: отчёт на
   *  полминуты, который прерывают раз в полминуты, не пришёл бы никогда. */
  async function read(isAsked: boolean): Promise<void> {
    if (client === undefined) return
    /* Чтения падают вразнобой, а осмотр был до секунды назад: упавшее после него осталось бы неспрошенным. */
    trouble = readTrouble(client, trouble)
    /* Список свой: пока ждём, `trouble` сменит следующий осмотр. */
    const { queries = [], reads = [] } = trouble ?? {}
    readAt = Date.now()
    if (isAsked) {
      /* Идущий запрос vue-query второй раз не отправит: ни замолчавший, ни тот, что ждёт паузы между повторами. */
      const busy = queries.filter(({ state }) => state.fetchStatus !== 'idle')
      await Promise.all(busy.map(({ queryKey }) => client.cancelQueries({ queryKey, exact: true })))
    }
    await Promise.allSettled([
      /* `fetchMeta` помнит, что просили: у бесконечного списка — следующую страницу. */
      ...queries.map((query) =>
        query.fetch(undefined, query.state.fetchMeta === null ? {} : { meta: query.state.fetchMeta }),
      ),
      ...reads.map((one) => one.retry()),
    ])
    look()
  }
  async function again(): Promise<void> {
    waiting = undefined
    if (document.visibilityState !== 'visible') return
    pause = Math.min(pause * 2, MAX_AGAIN_MS)
    await read(false)
  }
  function comeBack(): void {
    const isRecent = Date.now() - readAt < MIN_GAP_MS
    if (words.value !== undefined && document.visibilityState === 'visible' && !isRecent) void read(false)
  }
  async function retry(): Promise<void> {
    isRetrying.value = true
    const limit = new Promise((resolve) => {
      setTimeout(resolve, MAX_RETRY_MS)
    })
    await Promise.race([read(true), limit])
    isRetrying.value = false
  }

  onMounted(() => {
    if (client === undefined) return
    const { signal } = listeners
    hosts.add(isVisible)
    const unsubscribe = client.getQueryCache().subscribe(({ query }) => {
      if (query.state.status === 'error' || query.state.fetchStatus === 'fetching') lookLater()
    })
    signal.addEventListener('abort', unsubscribe, { once: true })
    document.addEventListener('visibilitychange', comeBack, { signal })
    window.addEventListener(
      'online',
      () => {
        if (words.value !== undefined) void read(true)
      },
      { signal },
    )
    lookLater()
  })
  watch(
    () => Array.from(directReads, (one) => one.error()),
    (errors) => {
      if (hosts.has(isVisible) && errors.some((error) => error !== undefined)) lookLater()
    },
  )
  onBeforeUnmount(() => {
    hosts.delete(isVisible)
    listeners.abort()
    clearTimeout(looking)
    clearTimeout(waiting)
  })

  return { words, isRetrying, retry }
}
