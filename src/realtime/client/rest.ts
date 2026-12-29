import type { QueryCache } from '@tanstack/vue-query'

import { liveLists } from '../../tables/live-lists.ts'

/* Safari does not tell when a tab is idle. */
const IDLE_MS = 200
const AGAIN_MS = 300
/** The key of a query that stands for a list of `/tables`. */
export const LIST = 'useList'

export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const idle = (): Promise<unknown> =>
  'requestIdleCallback' in window ? new Promise<unknown>((resolve) => requestIdleCallback(resolve)) : wait(IDLE_MS)

/** The reads that are being made now. */
export const underWay = (cache: QueryCache): Promise<unknown>[] =>
  [
    ...cache.getAll().map(({ state, promise }) => (state.fetchStatus === 'fetching' ? promise : undefined)),
    ...Array.from(liveLists.keys(), (list) => list.underWay()),
  ].filter((read) => read !== undefined)

/** The page has got its first answer, or asks for nothing. */
function isAnswered(cache: QueryCache): boolean {
  const all = [
    /* What stands for a list (`./lists.ts`) has an answer when the list has failed too: the list says it itself. */
    ...cache.getAll().map(({ queryKey, state }) => queryKey[0] !== LIST && state.data !== undefined),
    ...Array.from(liveLists.keys(), (list) => list.isAnswered()).filter((is) => is !== undefined),
  ]
  return all.length === 0 || all.includes(true)
}

/* oxlint-disable no-await-in-loop -- both are made of waiting: an answer may lead to the next question */

/** A page that cannot read has no use for messages about what to read. */
export async function firstRead(cache: QueryCache): Promise<void> {
  while (!isAnswered(cache)) await wait(AGAIN_MS)
}

/** The page has all it has asked for, and the tab has nothing to do: what comes now takes nothing from the first screen. */
export async function atRest(cache: QueryCache): Promise<void> {
  do {
    await Promise.allSettled(underWay(cache))
    await idle()
    if (underWay(cache).length === 0) await firstRead(cache)
  } while (underWay(cache).length > 0)
}
