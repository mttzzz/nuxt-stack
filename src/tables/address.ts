/* THE SELECTION IN THE ADDRESS: sort, search, tab and filters ⇄ route query. The project passes the router and the route. Written with
   `replace`, so «Back» leaves the page; with `history: 'push'` each choice is an entry of its own and «Back» undoes it. */

import {
  computed,
  type ComputedRef,
  getCurrentInstance,
  nextTick,
  onMounted,
  type Ref,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { type AddressQuery, filterKeys, firstValue, foreignQuery, pageOf, type RouteLike } from './filters.ts'
import { VISIT_MARK } from './place.ts'
import type { Filters } from './use-filters.ts'

/** What is needed from the router: Nuxt's `useRouter()` fits as is. */
export interface RouterLike {
  replace(to: { query: AddressQuery; hash?: string }): unknown
  /** Needed for `history: 'push'`. */
  push?(to: { query: AddressQuery; hash?: string; state?: Record<string, number> }): unknown
}

export interface ListSort {
  by: string
  order: 'asc' | 'desc'
}

export interface ListAddressOptions {
  /** The page's route (Nuxt's `useRoute()`, not `vue-router`'s: on leaving, the latter already shows the other page's). */
  route: RouteLike
  router: RouterLike
  filters?: Filters
  defaultSort: ListSort
  /** Allowed `sortBy` values: a foreign one from the address is replaced with the default. */
  sortKeys?: readonly string[]
  /** Parameter of the quick switch outside the filters. */
  tabKey?: string
  /** The tab while the address names none, so the first read already asks for it. In the address, an empty value (`?kind=`) is «all». */
  tabInitial?: string
  /** `push`: a chosen sort, search, filter or tab is a history entry and «Back» undoes it; typing on in a field stays one entry. */
  history?: 'push' | 'replace'
}

export interface ListAddress {
  sortBy: ComputedRef<string>
  sortOrder: ComputedRef<'asc' | 'desc'>
  search: Ref<string>
  tab: Ref<string | null>
  setSort: (by: string, order: 'asc' | 'desc') => void
  /** Header click: ascending → descending → the order the list opens with. */
  toggleSort: (by: string) => void
  /** List request parameters, without `cursor` and `limit`. */
  query: ComputedRef<Record<string, string>>
}

/* `cursor` and `limit` come from the rows request; they do not belong in the address. */
const RESERVED = ['cursor', 'limit', 'sortBy', 'sortOrder', 'search']

function sameQuery(left: AddressQuery, right: AddressQuery): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every((key) => JSON.stringify(left[key]) === JSON.stringify(right[key]))
}

export function useListAddress(options: ListAddressOptions): ListAddress {
  const { route, router, filters, defaultSort, sortKeys, tabKey, tabInitial = '', history: mode = 'replace' } = options
  const page = pageOf(route)
  const reserved = tabKey === undefined ? RESERVED : [...RESERVED, tabKey]

  const isSortKey = (by: string) => sortKeys === undefined || sortKeys.includes(by)
  /* Another list on this page has been seen writing its sort. */
  let hasNeighbour = false
  function readSort(query: AddressQuery, current: ListSort): ListSort {
    const by = firstValue(query.sortBy)
    /* A foreign key is the sort of a second list on this page: one's own does not change. */
    if (by !== undefined && !isSortKey(by)) {
      hasNeighbour = true
      return { ...current }
    }
    const order = firstValue(query.sortOrder)
    return { by: by ?? defaultSort.by, order: order === 'asc' || order === 'desc' ? order : defaultSort.order }
  }
  const readTab = (query: AddressQuery) =>
    tabKey === undefined ? null : (firstValue(query[tabKey]) ?? tabInitial) || null

  const sort = shallowRef(readSort(route.query, defaultSort))
  const search = ref(firstValue(route.query.search) ?? '')
  const tab = ref(readTab(route.query))

  const query = computed(() => ({
    sortBy: sort.value.by,
    sortOrder: sort.value.order,
    ...(search.value !== '' && { search: search.value }),
    /* An empty string means "all", same as `null`: that is what the switch on the page calls it. */
    ...(tabKey !== undefined && tab.value ? { [tabKey]: tab.value } : {}),
    ...filters?.apiFilters.value,
  }))

  /* Only a choice is written: an address without a sort means the default one. */
  function sortInAddress(): AddressQuery {
    const { by, order } = sort.value
    const isDefault = by === defaultSort.by && order === defaultSort.order
    const held = firstValue(route.query.sortBy)
    /* A second list's sort stays where it is. */
    if (isDefault && held !== undefined && !isSortKey(held)) return { sortBy: held, sortOrder: route.query.sortOrder }
    /* With a second list the default is written out instead of leaving: without a sort the other would take its own default. */
    if (isDefault && (held === undefined || !hasNeighbour)) return { sortBy: undefined, sortOrder: undefined }
    return { sortBy: by, sortOrder: order }
  }

  /* The address names the tab only while it is not the initial one. */
  function tabInAddress(): AddressQuery {
    if (tabKey === undefined) return {}
    const chosen = tab.value ?? ''
    return { [tabKey]: chosen === tabInitial ? undefined : chosen }
  }

  /* The address itself has just brought the selection. */
  let fromAddress = false

  /* Fields typed into: an entry per letter would bury the way out of the list. */
  const typed = new Set([
    'search',
    ...(filters?.definitions ?? [])
      .filter(({ type }) => type === 'text' || type === 'number' || type === 'number-range')
      .flatMap((definition) => filterKeys(definition)),
  ])
  /* The same entry goes on while only typed fields change, each adding to or cutting from what it held. */
  const isTypingOn = (was: AddressQuery, now: AddressQuery) =>
    Object.keys({ ...was, ...now }).every((key) => {
      if (JSON.stringify(was[key]) === JSON.stringify(now[key])) return true
      const before = firstValue(was[key]) ?? ''
      const after = firstValue(now[key]) ?? ''
      return typed.has(key) && before !== '' && after !== '' && (before.startsWith(after) || after.startsWith(before))
    })

  /* `isOpening`: the address only catches up with the list as it opens, which is no choice of a person. */
  function write(isOpening = false): void {
    /* The page is being left: writing now would go to another page's address. */
    if (pageOf(route) !== page) return
    const own = { ...query.value, ...filters?.addressFilters.value, ...sortInAddress(), ...tabInAddress() }
    /* Then only what is missing from it is appended. Rewriting what it names means answering the second list on the same page,
       and it will answer us, and so on endlessly. */
    const next = fromAddress
      ? { ...own, ...route.query }
      : { ...foreignQuery(route.query, filters?.definitions ?? [], reserved), ...own }
    const isChoice = !isOpening && !fromAddress
    fromAddress = false
    if (sameQuery(next, route.query)) return
    const to = { query: next, hash: route.hash }
    if (mode !== 'push' || !isChoice || !router.push || isTypingOn(route.query, next)) {
      void router.replace(to)
      return
    }
    /* The new entry is the same visit of the list: «Back» to it from a row's page finds the row. */
    const visit: unknown = globalThis.history?.state?.[VISIT_MARK]
    void router.push({ ...to, ...(typeof visit === 'number' && { state: { [VISIT_MARK]: visit } }) })
  }

  watch(query, () => write())
  watch(
    () => route.query,
    (changed) => {
      if (pageOf(route) !== page) return
      fromAddress = true
      /* A new object even with the same values: `query` is recomputed and `write` puts back into the address what the link did not bring. */
      sort.value = readSort(changed, sort.value)
      search.value = firstValue(changed.search) ?? ''
      tab.value = readTab(changed)
      filters?.apply(changed)
    },
  )
  /* The first write happens after mounting: a navigation from `setup` would break the one in progress. */
  if (getCurrentInstance()) onMounted(() => write(true))
  else void nextTick(() => write(true))

  function setSort(by: string, order: 'asc' | 'desc'): void {
    if (isSortKey(by)) sort.value = { by, order }
  }

  return {
    sortBy: computed(() => sort.value.by),
    sortOrder: computed(() => sort.value.order),
    search,
    tab,
    setSort,
    toggleSort(by) {
      if (sort.value.by !== by) setSort(by, 'asc')
      else if (sort.value.order === 'asc') setSort(by, 'desc')
      else if (by === defaultSort.by) setSort(by, 'asc')
      else setSort(defaultSort.by, defaultSort.order)
    },
    query,
  }
}
