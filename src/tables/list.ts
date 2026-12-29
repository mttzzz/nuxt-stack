/* THE WHOLE LIST: filters, the selection in the address and the rows as one object. `/tables/data-table` draws it, and the search, the filter bar
   and the column headers take their parts from it. The route, the router and whose cache it is come from the project. */

import { computed, type ComputedRef, onMounted, onScopeDispose, type Ref, shallowRef, toValue, watch } from 'vue'

import { type createFailureText, type Failure, isOutage } from '../errors/index.ts'
import { type ListAddress, type ListAddressOptions, useListAddress } from './address.ts'
import type { FilterDefinition } from './filters.ts'
import { type InfiniteRows, type InfiniteRowsOptions, useInfiniteRows } from './rows.ts'
import { type Filters, useFilters } from './use-filters.ts'

export interface ListOptions<Row, Extra>
  extends Omit<ListAddressOptions, 'filters'>, Omit<InfiniteRowsOptions<Row, Extra>, 'query'> {
  filters?: readonly FilterDefinition[]
  /** What the page limits the list to (`partnerId`, `limit`): in the request, not in the address or filters. Stronger than a filter of the same key. */
  scope?: () => Record<string, unknown>
  /** Under which name the filters are remembered, `route.name` by default: a project that remembered them by path passes `route.path`. */
  memoryKey?: string
  /** The project's words for a failure (its `createFailureText`): the table says refusals with them. */
  failureText?: ReturnType<typeof createFailureText>
}

export interface List<Row, Extra = unknown> extends InfiniteRows<Row, Extra>, ListAddress {
  filters: Filters
  /** The answer to a new selection is taking a noticeable time while the previous rows are on the screen: time to show they are the previous ones. */
  isLate: Readonly<Ref<boolean>>
  /** The URL and the selection as one string: whether it is the same list. */
  key: ComputedRef<string>
  /** The screen waits for an answer: a late one over the previous rows, or the first, an outage included. For a spinner beside the table. */
  isLoading: ComputedRef<boolean>
  /** A failure that whoever draws the list names: a refusal on the merits, or any failure with `ownFailure`. The strip takes the others. */
  refusal: ComputedRef<Failure | undefined>
  failureText: ListOptions<Row, Extra>['failureText']
}

/* The answer almost always comes sooner: a bar and faded rows flashing for a frame would look like jitter. */
const LATE_MS = 200

/** Called in a page's `setup`: the first load happens on mount. */
export function useList<Row, Extra = unknown>({
  filters: definitions = [],
  scope,
  url,
  request,
  rowKey,
  cacheKey,
  ownFailure = false,
  memoryKey,
  failureText,
  live,
  every,
  ...options
}: ListOptions<Row, Extra>): List<Row, Extra> {
  const filters = useFilters(definitions, { route: options.route, memoryKey })
  const address = useListAddress({ ...options, filters })
  const query = () => ({ ...address.query.value, ...scope?.() })
  const rows = useInfiniteRows<Row, Extra>({ url, query, request, rowKey, cacheKey, ownFailure, live, every })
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

  const refusal = computed(() => {
    const failure = rows.failure.value
    return failure && (ownFailure || !isOutage(failure)) ? failure : undefined
  })
  /* A failure the strip is to name leaves the screen waiting: nothing else stands there. */
  const isAwaited = computed(() => {
    const status = rows.status.value
    if (status === 'error') return !refusal.value && rows.rows.value.length === 0
    return status === 'idle' || status === 'pending'
  })
  const isLoading = computed(() => isLate.value || (!rows.stale.value && isAwaited.value))

  const key = computed(() => JSON.stringify([toValue(url), query()]))
  return { ...rows, ...address, filters, isLate, isLoading, refusal, key, failureText }
}
