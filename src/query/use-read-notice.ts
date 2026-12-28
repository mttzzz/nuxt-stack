import { type Query, type QueryClient, VUE_QUERY_CLIENT } from '@tanstack/vue-query'
import { getCurrentInstance, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { type DirectRead, directReads } from '../errors/direct-reads.ts'
import { failedReads, isHung, isWaiting, type ReadTrouble, readTrouble } from './trouble.ts'

/* The page gets time to report the failure itself, and the strip time to notice that a read has recovered. The
   clock runs only while there is a failed or unanswered read. */
const LOOK_MS = 1000

/* The server has recovered, but nobody will tell the query: for data with no freshness lifetime there is nobody
   to repeat a failed read. The pause doubles. */
const AGAIN_MS = 30_000
const MAX_AGAIN_MS = 5 * 60_000
/* Tabs are also switched several times in a row. */
const MIN_GAP_MS = 5000
/* The server is silent on the retry too: we release the button, it can be asked once more. */
const MAX_RETRY_MS = 10_000

/* A page can have two headers (list and card), but there is one failure: the first visible one reports it. */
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

function ask(query: Query, isCut: boolean): Promise<unknown> {
  /* Remembers what was asked for: for an infinite list, the next page. Cancelling erases it. */
  const { fetchMeta: meta, fetchStatus } = query.state
  /* vue-query will not send an in-flight request a second time: neither one gone silent nor one waiting out the
     pause between retries. We do not wait for the cancel to finish: until the new send neither a request nor a
     failure would be visible, and an earlier click still awaiting a response would dismiss the strip. */
  if (isCut && fetchStatus !== 'idle') void query.cancel({ revert: true })
  return query.fetch(undefined, meta === null ? {} : { meta })
}

/** What the `notice.vue` strip should say and what its button does. */
export function useReadNotice() {
  const client = inject<QueryClient | undefined>(VUE_QUERY_CLIENT, undefined)
  const instance = getCurrentInstance()
  const words = ref<{ title: string; detail: string | undefined; color: 'error' | 'warning' }>()
  const isRetrying = ref(false)

  let trouble: ReadTrouble | undefined
  /* What is asked again, with words of the strip or without them: a page that has named its failure itself still has to come back. */
  let failed: ReadonlySet<Query | DirectRead> = new Set()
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
    failed = failedReads(client, failed)
    if (trouble !== undefined || failed.size > 0 || isWaiting(client)) lookLater()
    if (trouble === undefined && failed.size === 0) {
      hush()
      return
    }
    if ([...hosts].find((isShown) => isShown()) !== isVisible) {
      hush()
      return
    }
    /* Slow is not a failure yet. */
    const color = trouble?.isSlow && navigator.onLine ? 'warning' : 'error'
    words.value = trouble && { title: titleOf(trouble), detail: detailOf(trouble), color }
    /* We don't abort a slow read ourselves: a half-minute report would never finish. */
    if (failed.size === 0 && trouble?.isSlow) return
    /* It failed for everyone together: the jitter keeps all tabs from asking in the same second. */
    waiting ??= setTimeout(() => void again(), pause * (0.8 + Math.random() * 0.4))
  }
  function lookLater(): void {
    looking ??= setTimeout(look, LOOK_MS)
  }

  /** `isAsked`: a person asked or the network came back, so we also ask about what is merely silent for long.
   *  `isCut`: which of the in-flight requests to abort. */
  async function read(isCut: (query: Query) => boolean, isAsked = false): Promise<void> {
    if (client === undefined) return
    /* Reads fail at different times, and the inspection was up to a second ago: what failed after it would be left unasked. */
    trouble = readTrouble(client, trouble)
    failed = failedReads(client, failed)
    /* Keep our own lists: while we wait, the next inspection will replace `trouble`. */
    const { queries = [], slow = [], reads = [], slowReads = [] } = trouble ?? {}
    const all = new Set([...queries, ...reads, ...failed, ...(isAsked ? [...slow, ...slowReads] : [])])
    readAt = Date.now()
    await Promise.allSettled([...all].map((one) => ('state' in one ? ask(one, isCut(one)) : one.retry(isAsked))))
    look()
  }
  async function again(): Promise<void> {
    waiting = undefined
    if (document.visibilityState !== 'visible') return
    pause = Math.min(pause * 2, MAX_AGAIN_MS)
    /* After a failure a new request can go silent too: we abort it ourselves. The pauses grow,
       so a minutes-long report will fit between them. */
    await read(isHung)
  }
  /* Of several headers only the one in sight asks. */
  const hasTrouble = (): boolean => words.value !== undefined || waiting !== undefined
  function comeBack(): void {
    const isRecent = Date.now() - readAt < MIN_GAP_MS
    /* People switch tabs faster than a long report can arrive: we don't abort the one in flight. */
    if (hasTrouble() && document.visibilityState === 'visible' && !isRecent) void read(() => false)
  }
  async function retry(): Promise<void> {
    isRetrying.value = true
    const limit = new Promise((resolve) => {
      setTimeout(resolve, MAX_RETRY_MS)
    })
    await Promise.race([read(() => true, true), limit])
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
        if (hasTrouble()) void read(() => true, true)
      },
      { signal },
    )
    lookLater()
  })
  watch(
    () => Array.from(directReads, (one) => one.error() ?? one.asking?.()),
    (found) => {
      if (hosts.has(isVisible) && found.some((one) => one !== undefined)) lookLater()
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
