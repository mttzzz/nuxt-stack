/* WHILE THE CONNECTION IS ON AND NOTHING WAS MISSED, the data of a live query are fresh until a mark says otherwise: a return to the tab,
   a page opened again, the network that is back read nothing. Without the connection the rules of the project hold as they are.

   Not for ever: a table that `live` has forgotten sends no mark, and what is older than ten minutes is asked for at the next such moment. An
   answer that is still the same comes back empty. Nor for an answer that is also made of something outside the database. */

import type { Query, QueryClient, QueryObserverOptions } from '@tanstack/vue-query'

import { isLive } from './is-live.ts'

export interface Trust {
  /** Whatever has changed since the last read of the query, the tab would have heard. */
  isSure: (query: Query) => boolean
  /** The connection is on its way back and will tell in a moment. */
  isComing: () => boolean
  /** The same when the network is back: only now has its attempt a chance, so the wait begins anew. */
  isReturning: () => boolean
}

const TRUSTED_MS = 10 * 60_000

type Decision = QueryObserverOptions['refetchOnWindowFocus']
type StaleTime = QueryObserverOptions['staleTime']

const staleTimeOf = (staleTime: StaleTime, query: Query) =>
  typeof staleTime === 'function' ? staleTime(query) : staleTime

/** Returns what to call when the connection is back, or is not waited for any longer. */
export function trustConnection(client: QueryClient, { isSure, isComing, isReturning }: Trust): () => void {
  const postponed = new Map<Query, () => void>()

  function whenReturned(decision: Decision, staleTime: StaleTime, isAwaited: () => boolean) {
    const decide = (query: Query) => (typeof decision === 'function' ? decision(query) : decision)
    return (query: Query): ReturnType<typeof decide> => {
      if (isSure(query)) return query.isStaleByTime(TRUSTED_MS) && decide(query)
      if (!isAwaited()) return decide(query)
      postponed.set(query, () => {
        const answer = decide(query) ?? true
        if (answer === false || (answer !== 'always' && !query.isStaleByTime(staleTimeOf(staleTime, query)))) return
        void client.refetchQueries({ queryKey: query.queryKey, exact: true, type: 'active' }, { cancelRefetch: false })
      })
      return false
    }
  }

  /* The signatures are the library's own, without their nine parameters of type. */
  type Defaulted = (options: QueryObserverOptions & { _defaulted?: boolean }) => QueryObserverOptions
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
  const original = client.defaultQueryOptions.bind(client) as unknown as Defaulted
  const trusting: Defaulted = (options) => {
    const full = original(options)
    /* oxlint-disable-next-line no-underscore-dangle -- the library's own sign that nothing is left to be done */
    if (!options._defaulted) trust(full)
    return full
  }
  function trust(full: QueryObserverOptions): void {
    const { staleTime } = full
    if (!isLive(full.meta) || full.meta?.outside !== undefined || staleTime === 'static') return
    Object.assign(full, {
      staleTime(query: Query) {
        const own = staleTimeOf(staleTime, query) ?? 0
        return isSure(query) && own !== 'static' ? Math.max(own, TRUSTED_MS) : own
      },
      refetchOnWindowFocus: whenReturned(full.refetchOnWindowFocus, staleTime, isComing),
      refetchOnReconnect: whenReturned(full.refetchOnReconnect, staleTime, isReturning),
    })
  }
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
  client.defaultQueryOptions = trusting as unknown as typeof client.defaultQueryOptions

  /* What is on the screen already goes on with the options it has: the observer and whoever has made it hold the same object. */
  const shown = client.getQueryCache().getAll()
  for (const options of new Set(shown.flatMap(({ observers }) => observers.map((one) => one.options)))) trust(options)

  return () => {
    const asked = [...postponed]
    postponed.clear()
    for (const [query, ask] of asked) if (!isSure(query)) ask()
  }
}
