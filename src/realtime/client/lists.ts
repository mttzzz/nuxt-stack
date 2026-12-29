/* THE LISTS OF `/tables` ARE NO QUERIES, so each has one that stands for it: it is being read while the list reads its rows, whoever has asked
   for them, and reading it reads them. All that holds for a live query holds for the list by that. */

import { type Query, type QueryClient, type QueryKey, QueryObserver } from '@tanstack/vue-query'
import { watch } from 'vue'

import { type ListFailure, type LiveList, liveLists, sends } from '../../tables/live-lists.ts'
import { early, type EarlyRead } from './early.ts'
import { type Rereads, Unread } from './rereads.ts'
import { LIST } from './rest.ts'

let number = 0

const answerOf = (failure: ListFailure | undefined): unknown =>
  failure === undefined ? true : new Unread(failure.error, failure.hasRows)

type Following = Pick<Rereads, 'goesOn'> & { takeOver: (query: Query, read: EarlyRead) => unknown }

function follow(client: QueryClient, { goesOn, takeOver }: Following, list: LiveList) {
  /* Two lists of one address are two queries. */
  const hash = `nuxt-stack:list:${String((number += 1))}`
  let observer: QueryObserver | undefined
  let isShown = true
  let hide: (() => void) | undefined

  function show(isIt: boolean): void {
    isShown = isIt
    if (!isIt) {
      hide?.()
      hide = undefined
    } else {
      /* A list that comes back into sight is read if a message has come meanwhile: the library does it. */
      hide ??= observer?.subscribe(() => {})
    }
  }

  /** `readAt`: it has been read before anybody followed it, and is not read again for that. */
  function observe(readAt?: number): QueryObserver {
    const queryKey: QueryKey = [LIST, list.url()]
    return new QueryObserver(client, {
      queryKey,
      queryKeyHashFn: () => hash,
      async queryFn(): Promise<unknown> {
        return answerOf(await list.read())
      },
      ...(readAt !== undefined && { initialData: answerOf(list.failure()), initialDataUpdatedAt: readAt }),
      meta: {
        ownFailure: true,
        ...(list.every !== undefined && { every: list.every }),
        get live() {
          return list.live()
        },
      },
      /* Only a message reads it: a return, a restored network and a clock leave a list alone, with a connection or without. */
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: Number.POSITIVE_INFINITY,
      refetchOnMount: true,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: false,
      networkMode: 'always',
      retry: false,
    })
  }

  function start(readAt?: number): QueryObserver {
    observer = observe(readAt)
    show(isShown)
    return observer
  }

  /* Its first request has left already. One that is under way is waited for by `read`. */
  if (list.isAnswered() !== undefined) {
    const former = early.get(list)
    const query = start(list.underWay() ? undefined : (former?.startedAt ?? 0)).getCurrentQuery()
    /* Of a list that is not live nothing was noted, and the inspection of pages looks for it here all the same. */
    if (former) takeOver(query, former)
  }

  return {
    show,
    sends(isAsked: boolean) {
      /* Not before the first request: a list nobody has asked for yet would pass for a page that waits for an answer. */
      observer ??= start()
      /* Without a promise nothing is being read, whatever the state says: the cache may have been cleared meanwhile. */
      const query = observer.getCurrentQuery()
      if (query.promise === undefined) void observer.refetch({ cancelRefetch: false })
      else goesOn(query, isAsked)
    },
    leave() {
      show(false)
      if (observer) client.getQueryCache().remove(observer.getCurrentQuery())
    },
  }
}

/** Every list of the page, now and later. Returns how to stop. */
export function followLists(client: QueryClient, rereads: Following): () => void {
  const followed = new Map<LiveList, ReturnType<typeof follow>>()
  sends.tell = (list, isAsked) => followed.get(list)?.sends(isAsked)
  const stop = watch(
    () => new Map(liveLists),
    (lists) => {
      for (const [list, own] of followed) {
        if (lists.has(list)) continue
        followed.delete(list)
        own.leave()
      }
      for (const [list, isShown] of lists) {
        const own = followed.get(list) ?? follow(client, rereads, list)
        followed.set(list, own)
        own.show(isShown)
      }
    },
    { immediate: true, flush: 'sync' },
  )
  return () => {
    stop()
    sends.tell = undefined
    for (const own of followed.values()) own.leave()
    followed.clear()
  }
}
