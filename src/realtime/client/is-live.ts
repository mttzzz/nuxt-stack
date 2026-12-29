import type { Query, QueryMeta } from '@tanstack/vue-query'

/* `query.meta` is of whoever came last, and a component may have named its own `ownFailure` over the shared options. */
export const metasOf = (query: Query): (QueryMeta | undefined)[] => [
  query.meta,
  ...query.observers.map(({ options }) => options.meta),
]

export const isLive = (meta: QueryMeta | undefined): boolean => Array.isArray(meta?.live)

export const isLiveQuery = (query: Query): boolean => metasOf(query).some(isLive)
