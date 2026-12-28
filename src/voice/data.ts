/* WHAT THE PAGES OF «ЧТО НОВОГО» AND «СООБЩЕНИЯ ЛЮДЕЙ» ASK: the whole feed, the messages of people, their answers and the launches of
   announcements. Writes are not vue-query mutations: the page says a refusal beside the button, and the project's client would say it a
   second time. */

import { useInfiniteQuery } from '@tanstack/vue-query'
import { computed, type MaybeRefOrGetter, onScopeDispose, toValue, watch } from 'vue'

import { timeoutSignal } from '../errors/index.ts'
import { useOperation } from '../operations/client.ts'
import { voiceKeys } from './client.ts'
import type { InboxMessage, InboxPage, NewsPage, VoiceLaunch, VoiceState } from './types.ts'

interface Options {
  method?: string
  query?: Record<string, unknown>
  body?: unknown
  signal?: AbortSignal
  timeout?: number
}

/* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
type Fetch = <T>(url: string, options: Options) => Promise<T>
const request: Fetch = (url, options) =>
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller names the answer, as with `$fetch<T>` */
  (Reflect.get(globalThis, '$fetch') as Fetch)(url, options)

const READ_MS = 15_000
const WRITE_MS = 30_000

/* The feed changes with a rollout of the portal only. */
const NEWS_STALE_MS = 60_000

/** The whole feed, 20 entries a page, the newest first. */
export function useVoiceNews() {
  return useInfiniteQuery({
    queryKey: voiceKeys.news,
    queryFn: ({ pageParam, signal }) =>
      request<NewsPage>('/api/voice/news', {
        query: pageParam === '' ? {} : { before: pageParam },
        signal: timeoutSignal(READ_MS, signal),
      }),
    initialPageParam: '',
    getNextPageParam: (last) => last.next,
    staleTime: NEWS_STALE_MS,
    meta: { live: 'changes with a rollout of the portal only' },
  })
}

export interface InboxSelection {
  /** `all`: every state. */
  state: VoiceState | 'all'
  search: string
}

export function useVoiceInbox(selection: MaybeRefOrGetter<InboxSelection>) {
  return useInfiniteQuery({
    queryKey: computed(() => [...voiceKeys.inbox, toValue(selection).state, toValue(selection).search]),
    queryFn: ({ pageParam, signal, queryKey }) => {
      const [state, search] = queryKey.slice(voiceKeys.inbox.length)
      return request<InboxPage>('/api/voice/inbox', {
        query: {
          ...(state !== 'all' && { state }),
          ...(search !== '' && { search }),
          ...(pageParam !== 0 && { before: pageParam }),
        },
        signal: timeoutSignal(READ_MS, signal),
      })
    },
    initialPageParam: 0,
    getNextPageParam: (last) => last.next,
    meta: { live: 'read whenever the desk is opened' },
  })
}

/** One message as it is now: the list is by id, newest first, so the page that starts before the next id starts with it. */
export async function readInboxMessage(id: number): Promise<InboxMessage | undefined> {
  const { data } = await request<InboxPage>('/api/voice/inbox', {
    query: { before: id + 1 },
    signal: timeoutSignal(READ_MS),
  })
  return data[0]?.id === id ? data[0] : undefined
}

export function useVoiceAnswers() {
  const { run } = useOperation()
  return {
    take: (id: number) =>
      request<InboxMessage>(`/api/voice/inbox/${String(id)}/take`, { method: 'POST', timeout: WRITE_MS }),
    /* Under an operation key: a repeated press or a resend of the browser answers once. */
    answer: (id: number, text: string) =>
      run<InboxMessage>(`/api/voice/inbox/${String(id)}/answer`, { body: { text }, timeout: WRITE_MS }),
    done: (id: number, version: string) =>
      request<InboxMessage>(`/api/voice/inbox/${String(id)}/done`, {
        method: 'POST',
        body: { version },
        timeout: WRITE_MS,
      }),
  }
}

export const launchesKey = [...voiceKeys.summary, 'announcements'] as const

export const readLaunches = (signal: AbortSignal): Promise<VoiceLaunch[]> =>
  request<VoiceLaunch[]>('/api/voice/announcements', { signal: timeoutSignal(READ_MS, signal) })

/** Both writes answer the fresh list. */
export const launch = (version: string): Promise<VoiceLaunch[]> =>
  request<VoiceLaunch[]>('/api/voice/announcements', { method: 'POST', body: { version }, timeout: WRITE_MS })

export const withdraw = (id: number): Promise<VoiceLaunch[]> =>
  request<VoiceLaunch[]>(`/api/voice/announcements/${String(id)}/withdraw`, { method: 'POST', timeout: WRITE_MS })

/** `true` for exactly one tab of a person: that one shows the window. */
export const claimShown = async (id: number): Promise<boolean> =>
  (
    await request<{ show: boolean }>(`/api/voice/announcements/${String(id)}/shown`, {
      method: 'POST',
      timeout: WRITE_MS,
    })
  ).show

/* Some rows below the last one, so that the next page is there before the person scrolls to the end. */
const AHEAD = '600px'

/**
 * Asks for the next page when `end`, the element after the list, comes near the screen. A failed page is not asked again from here: the
 * strip over the page does that, or the button the list shows for a refusal.
 */
export function useReachEnd(
  end: () => HTMLElement | null | undefined,
  list: {
    hasNextPage: MaybeRefOrGetter<boolean>
    isFetching: MaybeRefOrGetter<boolean>
    isError: MaybeRefOrGetter<boolean>
    fetchNextPage: (options: { cancelRefetch: false }) => unknown
  },
): void {
  let observer: IntersectionObserver | undefined
  watch(
    /* Observed anew after every change: an observer says the state once at the start, and only changes of it later. */
    [end, () => toValue(list.hasNextPage), () => toValue(list.isFetching), () => toValue(list.isError)],
    ([element, hasNextPage, isFetching, isError]) => {
      observer?.disconnect()
      if (!element || !hasNextPage || isFetching || isError) return
      /* `scrollMargin` widens the screen of a scrolling panel too; engines without it wait for the end itself. */
      const options: IntersectionObserverInit & { scrollMargin?: string } = { rootMargin: AHEAD, scrollMargin: AHEAD }
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer?.disconnect()
        list.fetchNextPage({ cancelRefetch: false })
      }, options)
      observer.observe(element)
    },
    { immediate: true, flush: 'post' },
  )
  onScopeDispose(() => observer?.disconnect())
}
