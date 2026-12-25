/* FIRST PAGES for the lifetime of the browser tab: a table the user returns to shows the previous one while a fresh one
   is on its way. The key carries the viewer, the address and the selection. */

import type { ListPage } from './rows.ts'

/* One page per selection; beyond that the least recently used one is evicted. */
const LIMIT = 24

/* `Map` keeps insertion order: the oldest come first. */
const pages = new Map<string, ListPage<unknown>>()

export function readPage<Row, Extra>(key: string): ListPage<Row, Extra> | undefined {
  const page = pages.get(key)
  if (page !== undefined) {
    pages.delete(key)
    pages.set(key, page)
  }
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the key carries the address, and rows at one address have one type */
  return page as ListPage<Row, Extra> | undefined
}

export function writePage(key: string, page: ListPage<unknown>): void {
  pages.delete(key)
  pages.set(key, page)
  for (const oldest of pages.keys()) {
    if (pages.size <= LIMIT) return
    pages.delete(oldest)
  }
}

export function dropPage(key: string): void {
  pages.delete(key)
}

let generation = 0

/** Grows with every `clearListCache()`: what selects read before it is forgotten too. */
export const cacheGeneration = (): number => generation

/** Forget all first pages and what selects have read: sign-out and account switch. */
export function clearListCache(): void {
  pages.clear()
  generation += 1
}
