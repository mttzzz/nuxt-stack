/* THE WHOLE LIST: filters, the selection in the address and the rows as one object.
   `/tables/data-table` renders it, while search, the filter panel and column headers take their parts
   from it. The route, the router and whose cache this is come from the project. */

import { computed, type ComputedRef, onMounted, onScopeDispose, type Ref, shallowRef, toValue, watch } from 'vue'

import { type ListAddress, type ListAddressOptions, useListAddress } from './address.ts'
import type { FilterDefinition } from './filters.ts'
import { type InfiniteRows, type InfiniteRowsOptions, useInfiniteRows } from './rows.ts'
import { type Filters, useFilters } from './use-filters.ts'

export interface ListOptions<Row, Extra>
  extends Omit<ListAddressOptions, 'filters'>, Omit<InfiniteRowsOptions<Row, Extra>, 'query'> {
  filters?: readonly FilterDefinition[]
  /** The page's own limits on the list (`partnerId`, `limit`): sent in the request, but not put into the address
   * or the filters. Overrides a filter with the same key. */
  scope?: () => Record<string, unknown>
}

export interface List<Row, Extra = unknown> extends InfiniteRows<Row, Extra>, ListAddress {
  filters: Filters
  /** The response for a new query takes noticeable time and the old rows are on screen: time to show they are old. */
  isLate: Readonly<Ref<boolean>>
  /** Endpoint and query as one string: whether this is the same list. */
  key: ComputedRef<string>
  /** The option of the same name: what draws the list names its failures, an outage too. */
  ownFailure: boolean
}

/* The response almost always arrives sooner: a bar and faded rows flashing for one frame would look like jitter. */
const LATE_MS = 200

/** Called in the page's `setup`: the first load happens on mount. */
export function useList<Row, Extra = unknown>({
  filters: definitions = [],
  scope,
  url,
  request,
  rowKey,
  cacheKey,
  ownFailure = false,
  ...options
}: ListOptions<Row, Extra>): List<Row, Extra> {
  const filters = useFilters(definitions, { route: options.route })
  const address = useListAddress({ ...options, filters })
  const query = () => ({ ...address.query.value, ...scope?.() })
  const rows = useInfiniteRows<Row, Extra>({ url, query, request, rowKey, cacheKey, ownFailure })
  onMounted(rows.refresh)

  const isLate = shallowRef(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(rows.stale, (stale) => {
    clearTimeout(timer)
    isLate.value = false
    if (stale) {
      timer = setTimeout(() => {
        isLate.value = true
      }, LATE_MS)
    }
  })
  onScopeDispose(() => clearTimeout(timer))

  const key = computed(() => JSON.stringify([toValue(url), query()]))
  return { ...rows, ...address, filters, isLate, key, ownFailure }
}
