# Таблицы и фильтры на экране

Три функции порознь — строки, выборка в адресе, фильтры — и помощники: прокрутка списка, поиск в селекте формы, пресеты дат. Компонентов нет:
вид и редакторы рисует проект. Сессию, сокет и vue-query пакет не импортирует.

```ts
import {
  useFilters,
  useInfiniteRows,
  useListAddress,
  useListScroll,
  type FilterDefinition,
} from '@mttzzz/nuxt-stack/tables'

const definitions: FilterDefinition[] = [
  { key: 'status', label: 'Статус', type: 'select', options: statusOptions, defaultValue: ['open'] },
  { key: 'ownerId', label: 'Менеджер', type: 'select', asyncOptions: { endpoint: '/api/selects/users' } },
  { key: 'date', label: 'Дата', type: 'date-range' },
]

const route = useRoute() // из Nuxt
const router = useRouter()
const filters = useFilters(definitions, { route })
const address = useListAddress({ route, router, filters, defaultSort: { by: 'createdAt', order: 'desc' } })
const rows = useInfiniteRows<OrderRow>({
  url: '/api/orders', // ручка defineListHandler
  query: () => address.query.value,
  cacheKey: () => session.user?.id,
})
const table = useTemplateRef<{ $el: HTMLElement }>('table')
useListScroll(() => table.value?.$el, rows)
onMounted(() => rows.refresh())

onOrderChanged(() => rows.refreshHead()) // событие проекта
```

**Строки** (`useInfiniteRows`): `rows`, `totalItems`, `extra`, `status`, `failure` (`Failure` из `/errors`), `stale`, `hasMore`, `isEmpty`;
`refresh()`, `loadMore()`, `retry()`, `updateRow`, `removeRow`, `addRow`; живое обновление — `refreshHead()`, `pendingHeadCount`,
`applyPendingHead()`, `suspendInvalidation(ms)`, `nearTop`. Читает `$fetch` с повторами `retryRead`; свой транспорт —
`request(url, { query, signal })`. Выход и смена аккаунта — `clearListCache()`.

**Адрес** (`useListAddress`): `sortBy`, `sortOrder`, `search`, `tab` (`tabKey`), `toggleSort(by)`, `setSort`, `query`. **Фильтры**
(`useFilters`): `activeFilters`, `activeTokens` (с подписями), `availableFilters`, `apiFilters`, `addFilter`, `updateFilter`,
`toggleFilterValue`, `removeFilter`, `resetFilters`, `togglePersist`, `apply(query)`. Списку со страницами и номерами хватает фильтров:
`filters.apiFilters` — параметры запроса, `parseFilters` / `serializeFilters` / `filterLabel` / `foreignQuery` — то же функциями.

**Селект формы** — `useSelectSearch({ endpoint, modelValue, openRef, multiple })` по ручке `defineSelectHandler`: `items`, `searchTerm`,
`selected`, `loadInitial()`, `setSelectedByValue()`.

**Пресеты дат** — `/tables/date-presets`, без Vue и `drizzle-orm`: в адресе едет `datePreset=today`, дни считает сервер.

```ts
const bounds = datePreset ? presetBounds(datePreset, tz) : { from: dateFrom, to: dateTo }
dateRangeWhere(orders.createdAt, { ...bounds, kind: { moment: tz } })
```

- **`useRoute` — из Nuxt**, а не из `vue-router`: тот на уходе со страницы уже показывает чужой маршрут.
- **Первую загрузку зовёт страница** (`onMounted(rows.refresh)`): композабл сам ничего не читает. Смену `url` и `query` он ловит сам.
- **Срок запроса — 20 с** на всё: повторы и тело. Запрос первой страницы один: следующий ждёт его конца.
- **После сбоя догрузка молчит** до `retry()`. Тихое обновление в глубине списка строки правит, а сбой следующей страницы не снимает.
- **Тихое обновление у верха начинает список заново** с первой страницы: ниже неё строки догрузятся с её курсора. В глубине новые ждут в
  `pendingHeadCount`.
- **`cacheKey` — это кто смотрит**: пользователь и, если данные зависят, аккаунт. `undefined` — кеша нет.
- **Ссылка на ту же таблицу без фильтров** (пункт меню) открывает её как с нуля: запомненное, а без памяти — `defaultValue`.
- **Неназванное значение чипа** — «Загрузка...», «Нет в списке» или «Выбрано: 2», но не id. Статические `options`, которые ещё не приехали,
  передавайте пустым массивом.
- **Память фильтров — по имени маршрута** (`mega-filter-state:<route.name>`), одна на все `/users/:id`.
- Несколько значений едут в адрес и запрос через запятую: значение с запятой не поддерживается.
- **Пресет на колонке без времени** — `presetDays(token, zone)` и `kind: 'date'`: моменты `presetBounds` к западу от Гринвича сдвинули бы
  день.
- **`toggleSort`** на третьем щелчке возвращает порядок, с которым список открывается.
