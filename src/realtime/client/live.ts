import type { Query, QueryMeta } from '@tanstack/vue-query'

import { isConcernedBy, isNarrow, tableOf, type Way } from '../through.ts'
import type { Live, LivePart } from '../types.ts'

declare module '@tanstack/vue-query' {
  interface Register {
    queryMeta: {
      /** The tables the answer is made of (all that the endpoint reads), or a sentence saying why it is not live. `{ table, of, days }`:
       *  only rows that come through these circles, of these days. */
      live?: Live
      /** With `live`: a change is read again not more often than once in so many seconds. */
      every?: number
      /** With `live`: the answer is also made of something no message comes of (a bank, another program), in a sentence. Changes of the
       *  tables are heard, and `staleTime` and the reading on return stay as the project has set them. */
      outside?: string
      /** With `live`: seen while the tab is not, as a number in its title. The tab that keeps the connection of the browser reads it out of
       *  sight too. */
      isSeenHidden?: boolean
      [other: string]: unknown
    }
  }
}

/* `query.meta` is of whoever came last, and a component may have named its own `ownFailure` over the shared options. */
const metasOf = (query: Query): (QueryMeta | undefined)[] => [
  query.meta,
  ...query.observers.map(({ options }) => options.meta),
]

export const isLive = (meta: QueryMeta | undefined): boolean => Array.isArray(meta?.live)

export const isLiveQuery = (query: Query): boolean => metasOf(query).some(isLive)

const partsOf = (query: Query): LivePart[] =>
  metasOf(query).flatMap((meta) => (typeof meta?.live === 'object' ? meta.live : []))

/** Is the answer made of the table, or of one of its changed rows? Without `ids` any row may have changed, without `way` it has come through
 *  any circle. */
export const isMadeOf = (query: Query, table: string, ids?: readonly string[], way?: Way): boolean =>
  partsOf(query).some(
    (part) =>
      tableOf(part) === table &&
      (typeof part === 'string' || isNarrow(part) || ids === undefined || ids.includes(part[1])) &&
      (way === undefined || isConcernedBy(part, way)),
  )

/** Something was lost on this way, whatever table it was of. */
export function isLostWith(query: Query, way: Way): boolean {
  const parts = partsOf(query)
  return isLiveQuery(query) && (parts.length === 0 || parts.some((part) => isConcernedBy(part, way)))
}

/** Does it name this very row? */
export const isOfRow = (query: Query, table: string, id: string): boolean =>
  partsOf(query).some((part) => typeof part !== 'string' && !isNarrow(part) && part[0] === table && part[1] === id)

export const isSeenHidden = (query: Query): boolean => metasOf(query).some((meta) => meta?.isSeenHidden === true)

/** The wish of the project, in ms. */
export const pauseOf = (query: Query): number =>
  1000 * Math.max(0, ...metasOf(query).map((meta) => (typeof meta?.every === 'number' ? meta.every : 0)))
