/* LIST SELECTION IN THE ADDRESS: sorting, search, tab and filters ⇄ route parameters. The project passes in
   the router and the route. Written via `replace`: «Назад» leaves the page instead of stepping back
   through filters. */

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

import { type AddressQuery, firstValue, foreignQuery, pageOf, type RouteLike } from './filters.ts'
import type { Filters } from './use-filters.ts'

/** What is needed from the router: Nuxt's `useRouter()` fits as is. */
export interface RouterLike {
  replace(to: { query: AddressQuery; hash?: string }): unknown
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
  const { route, router, filters, defaultSort, sortKeys, tabKey } = options
  const page = pageOf(route)
  const reserved = tabKey === undefined ? RESERVED : [...RESERVED, tabKey]

  const isSortKey = (by: string) => sortKeys === undefined || sortKeys.includes(by)
  function readSort(query: AddressQuery, current: ListSort): ListSort {
    const by = firstValue(query.sortBy)
    /* A foreign key is the sorting of a second list on this page: our own does not change. */
    if (by !== undefined && !isSortKey(by)) return { ...current }
    const order = firstValue(query.sortOrder)
    return { by: by ?? defaultSort.by, order: order === 'asc' || order === 'desc' ? order : defaultSort.order }
  }
  const readTab = (query: AddressQuery) => (tabKey === undefined ? null : firstValue(query[tabKey]) || null)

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

  /* The address itself has just brought the selection. */
  let fromAddress = false

  function write(): void {
    /* The page is being left: writing now would go to another page's address. */
    if (pageOf(route) !== page) return
    const own = { ...query.value, ...filters?.addressFilters.value }
    /* Then only what is missing from it is appended. Rewriting what it names means answering the second list on the same page,
       and it will answer us, and so on endlessly. */
    const next = fromAddress
      ? { ...own, ...route.query }
      : { ...foreignQuery(route.query, filters?.definitions ?? [], reserved), ...own }
    fromAddress = false
    if (!sameQuery(next, route.query)) void router.replace({ query: next, hash: route.hash })
  }

  watch(query, write)
  watch(
    () => route.query,
    (changed) => {
      if (pageOf(route) !== page) return
      fromAddress = true
      /* A new object even with the same values: `query` is recomputed, and `write` puts back into the address
         what the link did not bring. */
      sort.value = readSort(changed, sort.value)
      search.value = firstValue(changed.search) ?? ''
      tab.value = readTab(changed)
      filters?.apply(changed)
    },
  )
  /* The first write happens after mounting: a navigation from `setup` would break the one in progress. */
  if (getCurrentInstance()) onMounted(write)
  else void nextTick(write)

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
