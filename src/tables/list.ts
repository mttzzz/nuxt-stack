/* СПИСОК ЦЕЛИКОМ: фильтры, выборка в адресе и строки одним объектом. Рисует его `/tables/data-table`, а поиск, панель фильтров и заголовки
   колонок берут из него своё. Маршрут, роутер и чей это кеш — от проекта. */

import { computed, type ComputedRef, onMounted, onScopeDispose, type Ref, shallowRef, toValue, watch } from 'vue'

import { type ListAddress, type ListAddressOptions, useListAddress } from './address.ts'
import type { FilterDefinition } from './filters.ts'
import { type InfiniteRows, type InfiniteRowsOptions, useInfiniteRows } from './rows.ts'
import { type Filters, useFilters } from './use-filters.ts'

export interface ListOptions<Row, Extra>
  extends Omit<ListAddressOptions, 'filters'>, Omit<InfiniteRowsOptions<Row, Extra>, 'query'> {
  filters?: readonly FilterDefinition[]
  /** Чем список ограничен страницей (`partnerId`, `limit`): уходит в запрос, а в адрес и фильтры — нет. Сильнее фильтра с тем же ключом. */
  scope?: () => Record<string, unknown>
}

export interface List<Row, Extra = unknown> extends InfiniteRows<Row, Extra>, ListAddress {
  filters: Filters
  /** Ответ на новую выборку едет заметное время, а на экране прежние строки: пора показать, что они прежние. */
  isLate: Readonly<Ref<boolean>>
  /** Ручка и выборка одной строкой: тот же ли это список. */
  key: ComputedRef<string>
  /** The option of the same name: what draws the list names its failures, an outage too. */
  ownFailure: boolean
}

/* Ответ почти всегда приходит быстрее: полоса и бледные строки, мелькнув на кадр, выглядели бы дрожанием. */
const LATE_MS = 200

/** Зовут в `setup` страницы: первая загрузка — при монтировании. */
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
