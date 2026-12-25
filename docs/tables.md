# Таблицы и фильтры на экране

A page's list is `useList` (rows, the selection in the address and filters as one object) and `DataTable`, which draws it. All of it also exists
apart: `useInfiniteRows`, `useListAddress`, `useFilters`, `useListScroll` — for a feed, a gallery or a board. With them go the filter bar and the
sortable header on Nuxt UI, a search in a form select and date presets. The package imports no session, socket or vue-query.

<a id="таблица-списка"></a>

## The list table

```vue
<script setup lang="ts">
import { type FilterDefinition, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'
import FilterBar from '@mttzzz/nuxt-stack/tables/filter-bar'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

const filters: FilterDefinition[] = [
  { key: 'status', label: 'Статус', type: 'select', options: statusOptions, defaultValue: ['open'] },
  { key: 'ownerId', label: 'Менеджер', type: 'select', asyncOptions: { endpoint: '/api/selects/users' } },
  { key: 'date', label: 'Дата', type: 'date-range' },
]
const list = useList<OrderRow>({
  route: useRoute(), // Nuxt's
  router: useRouter(),
  url: '/api/orders', // a defineListHandler route
  defaultSort: { by: 'createdAt', order: 'desc' },
  filters,
  cacheKey: () => session.user?.id,
})
onOrderChanged(() => void list.refreshHead()) // the project's event

const columns: DataTableColumn<OrderRow>[] = [
  { accessorKey: 'createdAt', header: createSortableHeader(list, 'createdAt', 'Дата'), meta: { width: '150px' } },
  { id: 'client', header: 'Клиент', meta: { weight: 2, minWidth: '180px' } },
  { accessorKey: 'amount', header: createSortableHeader(list, 'amount', 'Сумма') },
]
const selected = ref<OrderRow[]>([])

/* The typed text stays here until it is sent: with `v-model.lazy` on `list.search` any rerender — an answer, the spinner — would erase it. */
const typed = ref(list.search.value)
watch(list.search, (value) => (typed.value = value))
</script>

<template>
  <UInput
    v-model="typed"
    :loading="list.isLoading.value"
    aria-label="Поиск"
    @change="list.search.value = typed"
  />
  <FilterBar :filters="list.filters" />
  <DataTable
    v-model:selected="selected"
    :list="list"
    :columns="columns"
    :to="({ id }) => `/orders/${id}`"
    caption="Заказы"
    empty="Заказов пока нет"
  >
    <template #client-cell="{ row }">{{ row.original.client }}</template>
    <template #selected="{ rows }">на {{ sum(rows) }}</template>
  </DataTable>
</template>
```

It needs `@nuxt/ui` and an `id` on every row. What limits the list by the page rather than the person (`partnerId`, `limit`) goes in
`scope: () => ({ … })`: into the request, not into the address or filters.

- **The server or the network is down** (`isOutage`): the table says nothing. The first load keeps looking unanswered, a failed next page leaves
  «Показано 200 из 12 363», and the [strip](errors.md#полоска-о-сбое-чтения) under the page header says it in one place, asks again by itself and has
  the button. A failed quiet refresh keeps the rows, and the strip tells since when.
- **A refusal on the merits** (403, 404, 422) stands instead of the rows, or under them for a next page: the reason and «Повторить» — none for 401,
  403 and 404, which a repeat cannot change. The strip stays silent. A page that draws a `useList` list itself shows `list.refusal`: exactly the failures
  it has to name.
- **Where the strip is not seen** — a modal or a panel, a page without `UDashboardNavbar`, a project without `createQueryClient` — pass
  `ownFailure: true` to `useList`: the table says every failure itself, and the strip stays silent about this list. A failed quiet refresh is then
  silent: the rows stay.
- **Empty** — the `empty` words or the `#empty` slot. When a search or filters left nothing — «Ничего не нашлось» and a button that clears them, or your
  own `#nothing-found="{ reset }"`. The tab (`tabKey`) does not count as a filter: give an empty tab its words in `empty`.
- **The address names only what the person chose** (`useList` and `useListAddress`): the default sort is not written, an address without `sortBy`
  means it, and choosing it again removes it.
- **A quiet refresh** (`refreshHead`: a project's event, the strip) reads the loaded rows anew, in portions of up to 200 by the cursor, so no row on
  the screen stays as it was before a change, or after a deletion. Below the top, new rows wait under «Новых: 3» while the rows keep their places.
  Past 1 000 loaded rows the rest is let go and read again by scrolling.
- **A tab from the start:** `tabInitial` is the tab while the address names none, so the first read and the first-page cache are already its own. The
  address names the tab only when it differs; «all» (`''` or `null`) is written as `?kind=`.
- **A new selection:** the previous rows wait on the screen for the answer and fade only when it is late (`list.isLate`). `list.isLoading` is what the
  table waits on — a late answer or the first one, an outage included: give it to the spinner of a search field beside the table.
- **Height comes from the page:** the table takes the rest of the column (`flex flex-col min-h-0`) and scrolls by itself; without it, no taller than
  the screen.
- **A column's width** is in `meta`: its own (`width`) for a date, a number, buttons; a share of the rest (`weight`, no narrower than `minWidth`)
  for text. It does not depend on the content, so columns stay put while rows load. Text that does not fit wraps; `150px` is enough for a date with
  time, and give a number that must not break `class: { td: 'whitespace-nowrap' }`. When the columns do not fit, the table scrolls sideways.
- **Words stay whole** while they fit the column: `minWidth` is `11rem` by default, room for a word of about 17 letters. A longer word, an e-mail or a
  number is broken inside its own column and never runs under the next one; give such a column a larger `minWidth` to keep it on one line.
- **A column for wider screens:** `meta: { from: 'sm' }` (`md`, `lg`, `xl`, `2xl`) shows it once the table is that wide — Tailwind's breakpoints,
  measured on the table, so a panel on a laptop counts as narrow. The rest take its room.
  To show the value elsewhere in a narrow table, repeat it in the first cell with `@min-[40rem]:hidden` (`48rem` for `md`): Tailwind's own `@sm` and
  `@md` are other widths. It is in the page twice then, so `getByText` in a test needs `.filter({ visible: true })`.
- **A row** leads to a page (`to`; a new tab with Ctrl or the wheel) or opens a panel (`@open`). Links, buttons and fields inside it act on their
  own: they need no `@click.stop`. Selecting text does not open the row.
- **The selection** (`v-model:selected`) is the rows themselves, those that left the screen after a search or a sort included: take the sum over them
  in the `#selected` slot. A row that `removeRow` or a quiet refresh takes out of the list leaves the selection. With neither `to` nor `@open`, a
  click on a row checks it.
- **«Back» and «Forward»** return to the same row, even one deeper than the first page; a menu link and F5 open the list from the start.
- **`history: 'push'`** in `useList`: a chosen sort, search, filter or tab is a history entry of its own, and «Back» undoes it; typing on in a field
  stays one entry. By default the address is replaced, and «Back» leaves the page.
- **The project's words** for a refusal: pass your `createFailureText` function as `failureText` to `useList`. The strip has its own words.
- **The look** is the project's `ui.table` theme and a column's `meta.class`. A row's colour is the table's `meta`, an expanded row is
  `v-model:expanded` with the `#expanded` slot, as in `UTable`.
- **Another list in the same table** needs a different `key`: the table takes `list` only once.
- **The page holds only the rows near the screen:** the browser's search (Ctrl+F) will not find the others. A row not drawn yet counts as the
  average of those drawn, so rows of any height need no setting. Home, End and «Наверх» jump: a smooth scroll past rows not yet drawn stops
  halfway.
- **For tests:** scroll `getByRole('region', { name: 'Заказы' })` (`caption`), a row is `tr[data-index]`, the new-rows pill is the «Новых: 3» button.

A project on vue-query reaches a list with `invalidateQueries` through a query that only re-reads it. The key goes under what the project
invalidates:

```ts
useQuery({
  queryKey: [...ordersKeys.all, 'list'],
  queryFn: () => list.refreshHead().then(() => null),
  initialData: null,
  staleTime: Number.POSITIVE_INFINITY, // only an invalidation runs it
  meta: { ownFailure: true }, // the strip does not count it
})
```

## The parts on their own

A feed or a gallery instead of a table:

```ts
const rows = useInfiniteRows<Photo>({
  url: '/api/photos',
  query: () => address.query.value,
  cacheKey: () => session.user?.id,
})
const gallery = useTemplateRef<HTMLElement>('gallery')
useListScroll(() => gallery.value, rows)
onMounted(rows.refresh)
```

**Строки** (`useInfiniteRows`): `rows`, `totalItems`, `extra`, `status`, `failure` (`Failure` из `/errors`), `stale`, `hasMore`, `isEmpty`;
`refresh()`, `loadMore()`, `retry()`, `updateRow`, `removeRow`, `addRow`; живое обновление — `refreshHead()`, `pendingHeadCount`,
`applyPendingHead()`, `suspendInvalidation(ms, { drop? })`, `nearTop`; `onRemoved(listener)` tells which rows left the list. Читает `$fetch` с
повторами `retryRead`; свой транспорт — `request(url, { query, signal })`. Выход и смена аккаунта — `clearListCache()`.

A pill of your own for «N новых»: when the person returns to the top, the rows come in by themselves and `pendingHeadCount` is 0 at once. If the
pill fades out with an animation, let the count hide the pill only and keep the last non-zero number in its text: otherwise it leaves saying
«0 новых».

**Адрес** (`useListAddress`): `sortBy`, `sortOrder`, `search`, `tab` (`tabKey`), `toggleSort(by)`, `setSort`, `query`. **Фильтры**
(`useFilters`): `activeFilters`, `activeTokens` (с подписями), `availableFilters`, `apiFilters`, `addressFilters`, `addFilter`,
`updateFilter`, `toggleFilterValue`, `removeFilter`, `resetFilters`, `togglePersist`, `apply(query)`. Списку со страницами и номерами
хватает фильтров: `filters.apiFilters` — параметры запроса, `filters.addressFilters` — то, что писать в адрес, `parseFilters` /
`serializeFilters` / `filterLabel` / `foreignQuery` — то же функциями.

## Панель фильтров

```vue
<script setup lang="ts">
import FilterBar from '@mttzzz/nuxt-stack/tables/filter-bar'
</script>

<template>
  <FilterBar :filters="filters" />
</template>
```

Кнопка «Добавить фильтр» со списком по `category` и переключателем «Запоминать фильтры», «Сбросить все фильтры» и чипы выбранного в одну строку
со стрелками, когда они не влезают. Редактор — по `type` определения: значки, названия и варианты берутся из него, настраивать нечего. Нужны
`@nuxt/ui` и `@internationalized/date`; цвета и скругления — темы проекта.

- **`presetAs`** — что кладёт в фильтр кнопка готового периода. По умолчанию токен: в запросе `datePreset=today`, дни считает сервер (пресеты
  дат ниже). Сервер, который токенов не знает, молча отдал бы всё, поэтому ему — `presetAs="days"`: едут первый и последний день в часовой
  зоне браузера. Токена не должно быть и в `defaultValue`.
- **`:can-add="false"`** — без кнопки «Добавить фильтр» и переключателя «Запоминать фильтры»: фильтры добавляет своё окно, а чипы под ним их
  меняют и снимают.
- В `UDashboardToolbar` панели нужно `:ui="{ left: 'min-w-0 flex-1' }"`: без него она распирает строку, чипы не прокручиваются, а соседние
  кнопки уходят за край телефона.
- **Подпись на чипе — по-русски:** `01.12.2026`, `1 000 BYN`. Число без `numberLabel` стоит как есть: это бывает номер. С `numberLabel: 'BYN'` и
  подключённым [`/money/byn.css`](money.md) вместо букв стоит знак рубля.
- **Адрес пишете сами** (без `useListAddress`): `addressFilters` меняется и после `apply(query)`. Прежде чем писать, сравните его с
  `serializeFilters(definitions, parseFilters(definitions, route.query))`, иначе «Назад» потеряет номер страницы. Поле текста отдаёт значение на
  каждой паузе набора: `router.push` — только когда фильтр появился или снят, дальше `replace`.
- **Для тестов:** `mega-filter-add`, `mega-filter-option-<ключ>`, `mega-filter-value-<ключ>-<значение>` (`data-testid`), класс чипа
  `mega-filter-token`: первая кнопка в нём открывает редактор, вторая — «Удалить фильтр <название>».

## Заголовок с сортировкой

```ts
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

const columns = [
  { accessorKey: 'title', header: createSortableHeader(address, 'title', 'Название') },
  { accessorKey: 'ownerId', header: createSortableHeader(address, 'ownerId', 'i-lucide-user', 'Менеджер') },
]
```

Щелчок — `toggleSort` у `useListAddress`; отсортированная колонка выделена. У значка вместо слова назовите колонку четвёртым аргументом: его
читает программа чтения с экрана. Модуль берёт `UButton` из `#components`: тесту проекта, который его импортирует, он нужен так же, как своему
компоненту.

## Селект формы

`useSelectSearch({ endpoint, modelValue, openRef, multiple })` по ручке `defineSelectHandler`: `items`, `searchTerm`,
`selected`, `loadInitial()`, `setSelectedByValue()`; `labelOf(value)` — название значения, не выбирая его; `retry()` — спросить снова то, что не
прочиталось; `hasMore` — пришло ровно `initialLimit` (по умолчанию 100), остальное найдёт только поиск: скажите об этом под списком.

- **`modelValue` — в обе стороны.** Выбор пишется в форму, а значение, появившееся в форме (запись пришла позже списка), выбирается: из
  прочитанной выдачи, а нет там — по `selectedIds`. `''` и `null` — не выбрано. Выбранное стоит сразу, а подпись, пока названия нет, говорит
  почему: «Загрузка…», «Не загружено» или «Нет в списке».
- **Повторное открытие** (`openRef`) сбрасывает поиск и перечитывает выдачу, а пока она едет, на экране прежняя: `isLoading` — только когда
  показать нечего. Значение в форме открытие не стирает — форму сбрасывает форма; без `modelValue` выбор сбрасывается. Прочитанное
  забывается по `clearListCache()`.
- **Ожидание и сбой** называет сам список: в `items` вместо вариантов — «Загрузка…», «Не удалось загрузить список» и «Повторить» или «Нет доступа
  к списку», без них Nuxt UI написал бы «Нет данных». О сбое говорит и [полоска](errors.md#полоска-о-сбое-чтения), но под открытым окном её не
  видно. Говорите о `failure` сами — `ownFailure: true`, промолчат оба.
- **Пока едет ответ на набранное, Enter ничего не выбирает:** на экране прежняя выдача, и он взял бы из неё первую строку, то есть чужую запись.
  Щелчок по строке, которую человек видит, работает и тогда.
- **Ищете среди вариантов или берёте первый — `options`,** там только они. **Собираете из `items` свои** — сохраняйте строку целиком
  (`{ ...item, disabled }`): без `type` и `onSelect` строка о сбое станет обычным вариантом, а Enter снова выберет чужое.
- The `#item` slot also gets the «Повторить» row: tell it by its `icon`. The status rows themselves are headings (`type: 'label'`), and while they are
  in the list your own `#empty` is hidden.
- **`ignore-filter` обязателен:** ищет ручка. Без него Nuxt UI при наборе спрячет и слова о сбое, а сам напишет «Совпадений не найдено».
- **`isInitialized`** — в `items` есть ответ выдачи: на повторном открытии не гаснет, при отказе не поднимается.

Селект, который всегда на экране, — это `immediate`, `modelValue` и `openRef`, привязанный к `v-model:open`:

```ts
const open = ref(false)
const owner = useSelectSearch({
  endpoint: '/api/selects/users',
  modelValue: toRef(state, 'ownerId'),
  openRef: open,
  immediate: true,
})
```

```vue
<USelectMenu
  v-model="owner.selected.value"
  v-model:open="open"
  v-model:search-term="owner.searchTerm.value"
  :items="owner.items.value"
  :loading="owner.isLoading.value"
  ignore-filter
/>
```

Без `modelValue` открытие сбросит выбор, без `openRef` список не перечитается никогда. Без `immediate` селект считается стоящим в окне `openRef`:
пока оно закрыто, запросов нет.

## Пресеты дат

`/tables/date-presets`, без Vue и `drizzle-orm`: в адресе едет `datePreset=today`, дни считает сервер.

```ts
const bounds = datePreset ? presetBounds(datePreset, tz) : { from: dateFrom, to: dateTo }
dateRangeWhere(orders.createdAt, { ...bounds, kind: { moment: tz } })
```

## Ловушки

- **`useRoute` — из Nuxt**, а не из `vue-router`: тот на уходе со страницы уже показывает чужой маршрут.
- **The page calls the first load of `useInfiniteRows`** (`onMounted(rows.refresh)`): it reads nothing by itself. It catches changes of `url` and
  `query` on its own.
- **Эхо своей правки**: после `updateRow` событие 0,7 с ждёт и читает голову один раз. Уверены, что оно только ваше, —
  `suspendInvalidation(700, { drop: true })` его выбросит; чужая правка в этом окне останется незамеченной до следующего события.
- **Срок запроса — 20 с** на всё: повторы и тело. Идёт только время на экране: в скрытой вкладке повтор ждёт возврата, и срок вместе с ним.
  Запрос первой страницы один: следующий ждёт его конца, но после смены выборки не дольше 3 с, а паузу повтора прежней выборки не ждёт (у своего `request` повторы и паузы свои).
- **После сбоя догрузка молчит** до `retry()`. Тихое обновление в глубине списка строки правит, а сбой следующей страницы не снимает.
- **Тихое обновление у верха начинает список заново** с первой страницы: ниже неё строки догрузятся с её курсора. В глубине новые ждут в
  `pendingHeadCount`.
- **Скрытая вкладка**: `refreshHead()` только запоминает событие, одно обновление — при возврате на вкладку. Своя проверка видимости не нужна.
- **Своя правка строк** (`updateRow`, `removeRow`, `addRow`) сильнее летящего запроса: ответ первой страницы, отправленной до неё,
  отбрасывается и читается заново. После `updateRow` `refreshHead()` ждёт 700 мс: событие в этом окне не теряется, а выполняется в его конце.
- **`cacheKey` — это кто смотрит**: пользователь и, если данные зависят, аккаунт. `undefined` — кеша нет. Ключ снимается при отправке, и
  ответ, к приходу которого он стал другим, в кеш не идёт.
- **`stale`** — на экране ответ прежней выборки, пусть и пустой, а новый в пути: пустое состояние до ответа не убирайте.
- **Запоминается только выбор человека**: ссылка и «Назад» меняют фильтры на экране, но не память.
- **Два списка на одной странице.** `sortBy`, `sortOrder` и `search` в адресе без имени списка: `useListAddress` берите одному, второй
  держит сортировку и поиск у себя и отдаёт их в `query` строк. Фильтрам второго дайте своё имя и пустой адрес, иначе память у двоих
  общая: `useFilters(definitions, { route: { name: 'order-lines', path: route.path, query: {} } })`. Если в адрес пишут оба, чужой `sortBy`
  (не из `sortKeys`) своей сортировки не меняет.
- **Ссылка на ту же таблицу без фильтров** (пункт меню) открывает её как с нуля: запомненное, а без памяти — `defaultValue`.
- **Снятый фильтр с `defaultValue` остаётся снятым**: когда сняты все, в адресе пустой ключ (`status=`), в памяти — `null`. В запрос пустой
  ключ не идёт (`apiFilters`); пишете адрес сами — берите `addressFilters`.
- **Неназванное значение чипа** — «Загрузка...», «Нет в списке» или «Выбрано: 2», но не id. Статические `options`, которые ещё не приехали,
  передавайте пустым массивом.
- **Filter memory is kept by route name** (`mega-filter-state:<route.name>`), one for all of `/users/:id`. `memoryKey` in `useList` or `useFilters`
  names it otherwise: a project that kept it by path passes `route.path`.
- Несколько значений едут в адрес и запрос через запятую: значение с запятой не поддерживается.
- **Пресет на колонке без времени** — `presetDays(token, zone)` и `kind: 'date'`: моменты `presetBounds` там — ошибка, они сдвинули бы день.
- **`toggleSort`** на третьем щелчке возвращает порядок, с которым список открывается.
