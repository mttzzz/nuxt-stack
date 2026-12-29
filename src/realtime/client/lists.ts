/* THE LISTS OF `/tables` ARE NO QUERIES, so each has one that stands for it: it is being read while the list reads its rows, whoever has asked
   for them, and reading it reads them. All that holds for a live query holds for the list by that. */

import { type QueryClient, type QueryKey, QueryObserver } from '@tanstack/vue-query'
import { watch } from 'vue'

import { type LiveList, liveLists } from '../../tables/live-lists.ts'
import { type Rereads, Unread } from './rereads.ts'

let number = 0

function follow(client: QueryClient, { goesOn }: Pick<Rereads, 'goesOn'>, list: LiveList) {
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

  function observe(): QueryObserver {
    const queryKey: QueryKey = ['useList', list.url()]
    return new QueryObserver(client, {
      queryKey,
      queryKeyHashFn: () => hash,
      async queryFn(): Promise<unknown> {
        const failure = await list.read()
        return failure === undefined ? true : new Unread(failure.error, failure.hasRows)
      },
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

  list.onSend((isAsked) => {
    /* Not before the first request: a list nobody has asked for yet would pass for a page that waits for an answer. */
    if (observer === undefined) {
      observer = observe()
      show(isShown)
    }
    /* Without a promise nothing is being read, whatever the state says: the cache may have been cleared meanwhile. */
    const query = observer.getCurrentQuery()
    if (query.promise === undefined) void observer.refetch({ cancelRefetch: false })
    else goesOn(query, isAsked)
  })

  return {
    show,
    leave() {
      list.onSend(undefined)
      show(false)
      if (observer) client.getQueryCache().remove(observer.getCurrentQuery())
    },
  }
}

/** Every list of the page, now and later. Returns how to stop. */
export function followLists(client: QueryClient, rereads: Pick<Rereads, 'goesOn'>): () => void {
  const followed = new Map<LiveList, ReturnType<typeof follow>>()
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
    for (const own of followed.values()) own.leave()
    followed.clear()
  }
}
