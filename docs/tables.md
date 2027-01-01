# Tables and filters on screen

A page's list is `useList` (rows, the selection in the address and filters as one object) and `DataTable`, which draws it. All of it also exists
apart: `useInfiniteRows`, `useListAddress`, `useFilters`, `useListScroll` — for a feed, a gallery or a board. With them go the filter bar and the
sortable header on Nuxt UI, a search in a form select and date presets. The package imports no session, socket or vue-query.

<a id="таблица-списка"></a>

## The list table

```vue
<script setup lang="ts">
import SearchField from '@mttzzz/nuxt-stack/search-field'
import { actionsColumn, type FilterDefinition, useList } from '@mttzzz/nuxt-stack/tables'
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
onOrderChanged(() => void list.refreshHead()) // the project's event; with `stack.realtime` say `live` instead

const columns: DataTableColumn<OrderRow>[] = [
  { accessorKey: 'createdAt', header: createSortableHeader(list, 'createdAt', 'Дата'), meta: { width: '150px' } },
  { id: 'client', header: 'Клиент', meta: { weight: 2, minWidth: '180px' } },
  { accessorKey: 'amount', header: createSortableHeader(list, 'amount', 'Сумма') },
  actionsColumn(1), // the buttons of a row: how many
]
const selected = ref<OrderRow[]>([])
</script>

<template>
  <!-- `lazy`: searches on Enter or on leaving the field. -->
  <SearchField
    v-model.lazy="list.search.value"
    :loading="list.isLoading.value"
    placeholder="Номер или клиент"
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
    <template #actions-cell="{ row }">
      <UButton
        icon="i-lucide-trash"
        color="neutral"
        variant="ghost"
        aria-label="Удалить"
        @click="remove(row.original)"
      />
    </template>
    <template #selected="{ rows }">на {{ sum(rows) }}</template>
  </DataTable>
</template>
```

[`SearchField`](interface.md#the-search-field) keeps what is typed until it is sent. A `UInput` with `v-model.lazy` on `list.search` would lose it: any rerender,
an answer or the spinner, writes the former search back.

It needs `@nuxt/ui` and an `id` on every row. What limits the list by the page rather than the person (`partnerId`, `limit`) goes in
`scope: () => ({ … })`: into the request, not into the address or filters.

- **The server or the network is down** (`isOutage`): the table says nothing. The first load keeps looking unanswered, a failed next page leaves
  «Показано 200 из 12 363», and the [strip](errors.md#strip-about-a-failed-read) under the page header says it in one place, asks again by itself and has
  the button. A failed quiet refresh keeps the rows, and the strip tells since when.
- **A refusal on the merits** (403, 404, 422) stands instead of the rows, or under them for a next page: the reason and «Повторить» — none for 401,
  403 and 404, which a repeat cannot change. The strip stays silent. A page that draws a `useList` list itself shows `list.refusal`: exactly the failures
  it has to name.
- **Where the strip is not seen** — a modal or a panel, a page without `UDashboardNavbar`, a project without `createQueryClient` — pass
  `ownFailure: true` to `useList`: the table says every failure itself, and the strip stays silent about this list. A failed quiet refresh is then
  silent: the rows stay.
- **Empty** — the `empty` words or the `#empty` slot. When a search or filters left nothing — «Ничего не нашлось» and a button that clears them, or your
  own `#nothing-found="{ reset }"`. A filter left at its `defaultValue` is the page's own, so those words say it too: «Открытых заказов нет».
  The tab (`tabKey`) does not count as a filter: give an empty tab its words in `empty`.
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
  the screen. It keeps its header and a row: with less room (a phone with the keyboard up) the footer goes below the edge.
- **Under something tall on a phone on its side** (an upload area, a card) the table keeps two rows, and the box around it has to scroll then:
  `max-lg:landscape:overflow-y-auto` on the column that holds both. The body of a `UDashboardPanel` scrolls already. In a box that does not scroll the
  table takes what is left, as anywhere else, and the rows may be out of reach.
- **A column's width** is in `meta`: its own (`width`) for a date, a number, buttons; a share of the rest (`weight`, no narrower than `minWidth`)
  for text. It does not depend on the content, so columns stay put while rows load. Text that does not fit wraps; `150px` is enough for a date with
  time, and give a number that must not break `class: { td: 'whitespace-nowrap' }`. When the columns do not fit, the table scrolls sideways.
- **The minimums add up:** `width` and `minWidth` of all columns (`11rem` where neither is set) must come to less than the table is wide — about
  920 px on a 1280 px laptop with a sidebar — or the last columns are past the edge; in development the console says so. Moving a
  list from a table that sized columns by their content: open the old one at 390 px, read the widths the browser gave, and take them as `width` or
  `minWidth`.
- **Words stay whole** while they fit the column: `minWidth` is `11rem` by default, room for a word of about 17 letters. A longer word, an e-mail or a
  number is broken inside its own column and never runs under the next one; give such a column a larger `minWidth` to keep it on one line.
- **Columns past the edge** are told by a soft shade at that edge, until the end is reached.
- **The buttons of a row** stay in view: a last column with `id: 'actions'` is pinned to the right while the table scrolls sideways, on the ground of
  its row. Beyond 40 % of the table's width (four buttons on a phone) it is not pinned and scrolls with the others: put such actions into one menu.
  `:column-pinning="{ right: ['total'] }"` pins what you choose instead, `{}` nothing.
- **`actionsColumn(2)`** is that column for two icon buttons: 32 px each under a mouse, 40 px under a finger, with a gap between them, and a row no
  higher for it. The buttons stand in `#actions-cell` themselves, without a `<div>` around them. With a width of your own the buttons keep their own size.
  In a last column `id: 'actions'` of your own a button that stands alone looks as it is and takes a press of 40 px around it.
- **A column for wider screens:** `meta: { from: 'sm' }` (`md`, `lg`, `xl`, `2xl`) shows it once the table is that wide — Tailwind's breakpoints,
  measured on the table, so a panel on a laptop counts as narrow. The rest take its room.
  To show the value elsewhere in a narrow table, repeat it in the first cell with `@min-[40rem]:hidden` (`48rem` for `md`): Tailwind's own `@sm` and
  `@md` are other widths. It is in the page twice then, so `getByText` in a test needs `.filter({ visible: true })`.
- **A row** leads to a page (`to`; a new tab with Ctrl or the wheel) or opens a panel (`@open`). Links, buttons and fields inside it act on their
  own: they need no `@click.stop`. Selecting text does not open the row.
- **The selection** (`v-model:selected`) is the rows themselves, those that left the screen after a search or a sort included: take the sum over them
  in the `#selected` slot. A row that `removeRow` or a quiet refresh takes out of the list leaves the selection. A selected row that a search or a
  filter hides and someone else deletes stays in it and in its sum: the list cannot know without asking the server, so check the ids where you act on
  them. With neither `to` nor `@open`, a click on a row checks it.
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

<a id="live-rows"></a>

## Live rows

With [`stack.realtime`](realtime.md) a list names the tables its endpoint reads, in the words of [`meta.live`](realtime.md#queries-name-their-tables), or says in a
sentence why it is not live. A changed row is then on the screen by itself; the project sends no event and calls no `refreshHead`.

```ts
const claims = useList<Claim>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/claims',
  defaultSort: { by: 'createdAt', order: 'desc' },
  live: ['claims', 'partners'],
  every: 5, // as beside `meta.live`: not more often than once in 5 s
})
const month = useInfiniteRows<Task>({
  url: '/api/tasks',
  query: () => ({ from: first.value, to: last.value }),
  live: () => [{ table: 'tasks', days: [first.value, last.value] }], // a getter: the days follow the choice
})
```

- **A change is a quiet refresh:** the loaded rows are read anew, those deep in the list keep their places, new ones wait under «Новых: 1», the selection and what is
  being typed in a row stay. When it is read, how often, what a loss, a hidden tab or a lost right mean is the same as for a query, and so is
  [the read after connecting](realtime.md#queries-name-their-tables).
- **Without a connection** a list lives as without `live`: no read on a return to the tab. One thing is added: after a `useMutation` that has succeeded it is read
  again.
- **The person's own edit:** the message about it waits for the end of the quiet window (`updateRow`, `suspendInvalidation`) and costs one read. It is never thrown
  away, even with `drop: true`: it cannot be told from a colleague's.
- **A read that has failed** is told by the strip, which asks again, as before. A change that has not been read because of it is also read half a minute later, so a
  list with `ownFailure` catches up too.
- **In `<KeepAlive>`** a list out of sight reads nothing, and reads once when it is shown again if something has changed.
- **The options of a select** need no `live`: with `openRef` they are read each time it opens. The name on the chip of a filter stays until the page is opened again.
- **A query of your own that only calls `refreshHead`** (below) is needless when `meta.live` was all it was for: with both each change is read twice.

Without live messages a project on vue-query reaches a list with `invalidateQueries` through a query that only re-reads it. The key goes under what the project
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

**Rows** (`useInfiniteRows`): `rows`, `totalItems`, `extra`, `status`, `failure` (`Failure` from `/errors`), `stale`, `hasMore`, `isEmpty`;
`refresh()`, `loadMore()`, `retry()`, `updateRow`, `removeRow`, `addRow`; live updates — `refreshHead()`, `pendingHeadCount`,
`applyPendingHead()`, `suspendInvalidation(ms, { drop? })`, `nearTop`; `onRemoved(listener)` tells which rows left the list. It reads with `$fetch`
with `retryRead` retries; for your own transport — `request(url, { query, signal })`. Sign-out and account switch — `clearListCache()`.

A pill of your own for «N новых»: when the person returns to the top, the rows come in by themselves and `pendingHeadCount` is 0 immediately. If the
pill fades out with an animation, let the count hide the pill only and keep the last non-zero number in its text: otherwise it leaves saying
«0 новых».

**Address** (`useListAddress`): `sortBy`, `sortOrder`, `search`, `tab` (`tabKey`), `toggleSort(by)`, `setSort`, `query`. **Filters**
(`useFilters`): `activeFilters`, `activeTokens` (with labels), `availableFilters`, `apiFilters`, `addressFilters`, `addFilter`,
`updateFilter`, `toggleFilterValue`, `removeFilter`, `resetFilters`, `togglePersist`, `apply(query)`. A list with numbered pages needs only
the filters: `filters.apiFilters` is the request parameters, `filters.addressFilters` is what to write into the address, `parseFilters` /
`serializeFilters` / `filterLabel` / `foreignQuery` are the same thing in the form of functions.

## The key of a row

`UTable` ties everything a person is in the middle of to the key of a row: an open menu, a tick, an expanded row, a word being typed. By default
the key in Nuxt UI is the place in the list, and a new row on top hands all of it to a neighbour. The package makes it the row's own `id`:

| The row                               | Its key                              |
| ------------------------------------- | ------------------------------------ |
| has an `id`, a string or a number     | the `id`                             |
| has none                              | its place in the list, as in Nuxt UI |
| stands under another (`get-sub-rows`) | `<key of the parent>.<id>`           |
| the second one with the same `id`     | `<id>~2`: both are shown             |

- **The id has another name?** Give it: `:get-row-id="({ partner }) => String(partner.id)"`. Needed wherever a row has a menu, a field, a switch, a tick or
  an expansion.
- `row-selection`, `expanded` and `row-pinning` are kept by the key: `{ [order.id]: true }`, not `{ 0: true }`. The number of a row is `row.index`, not `row.id`.
- Two rows of one record (a list joined with something) are told apart by their order only: when the first goes, the second takes its key. If they are different things
  to a person, give them a key of their own: ``:get-row-id="({ id, tag }) => `${id}-${tag}`"``.
- A row of the next page is another row: its fields and menus are made anew, nothing is left of the previous one.

## Filter bar

```vue
<script setup lang="ts">
import FilterBar from '@mttzzz/nuxt-stack/tables/filter-bar'
</script>

<template>
  <FilterBar :filters="filters" />
</template>
```

The «Добавить фильтр» button with a list by `category` and the «Запоминать фильтры» switch, «Сбросить все фильтры» and the chips of what is chosen in one line
with arrows when they do not fit. The editor follows the definition's `type`: icons, names and options are taken from it, there is nothing to configure. It needs
`@nuxt/ui` and `@internationalized/date`; colours and rounding come from the project's theme.

- **`presetAs`** — what a ready-made period button puts into the filter. By default a token: the request has `datePreset=today`, the server works out the dates (date
  presets below). A server that does not know tokens would silently return everything, so for it use `presetAs="days"`: the first and last day in the browser's
  time zone are sent, or in that of `zone="America/Detroit"`, where all go by the clock of one place: the calendar opens on its day and marks it as today. There must be no token in `defaultValue` either.
- **`:can-add="false"`** — without the «Добавить фильтр» button and the «Запоминать фильтры» switch: your own window adds the filters, and the chips under it
  change and remove them.
- **Under a finger** the two buttons stand in a row, 40 px each, and «Сбросить все фильтры» is there only with something to reset; the chips are swiped, without arrows. A test on a touch
  screen looks for it after a filter is chosen.
- In a panel's `UDashboardToolbar`, `:ui="{ left: 'min-w-0 flex-1' }"` is needed: without it the bar stretches the line, the chips do not scroll, and the neighbouring
  buttons go off the edge of a phone.
- **The chip label is in Russian:** `01.12.2026`, `1 000 BYN`; with `@nuxtjs/i18n`, in [the language of the page](languages.md). A number without `numberLabel` stands as is: it may be an identifying number. With `numberLabel: 'BYN'` and
  [`/money/byn.css`](money.md) included, the ruble sign stands instead of the letters.
- **You write the address yourself** (without `useListAddress`): `addressFilters` changes after `apply(query)` too. Before writing, compare it with
  `serializeFilters(definitions, parseFilters(definitions, route.query))`, otherwise «Назад» will lose the page number. A text field gives its value on
  every pause in typing: `router.push` only when a filter has appeared or been removed, `replace` after that.
- **For tests:** `mega-filter-add`, `mega-filter-option-<key>`, `mega-filter-value-<key>-<value>` (`data-testid`), the chip class
  `mega-filter-token`: the first button in it opens the editor, the second is «Удалить фильтр <name>».

## Sortable header

```ts
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

const columns = [
  { accessorKey: 'title', header: createSortableHeader(address, 'title', 'Название') },
  { accessorKey: 'ownerId', header: createSortableHeader(address, 'ownerId', 'i-lucide-user', 'Менеджер') },
]
```

A click calls `toggleSort` of `useListAddress`; the sorted column is highlighted. With an icon instead of a word, name the column in the fourth argument: a screen reader reads it. The module takes `UButton` from `#components`: a project test that imports it needs `UButton` just as its own component does.

## Form select

`useSelectSearch({ endpoint, modelValue, openRef, multiple })` over a `defineSelectHandler` endpoint: `items`, `searchTerm`, `selected`, `loadInitial()`, `setSelectedByValue()`; `labelOf(value)` is the name of a value, without selecting it; `retry()` asks again for whatever failed to read; `hasMore` means exactly `initialLimit` (100 by default) arrived, and only search will find the rest: say so under the list.

- **`modelValue` works both ways.** A choice is written to the form, and a value that appears in the form (the record arrived after the list) gets selected: from the results already read, and if it is not there, by `selectedIds`. `''` and `null` mean nothing is selected. The selected value is shown immediately, and while there is no name, the label says why: «Загрузка…», «Не загружено» or «Нет в списке».
- **Reopening** (`openRef`) resets the search and rereads the results, and while they are on the way, the previous ones stay on screen: `isLoading` only when there is nothing to show. Opening does not erase the value in the form, the form is reset by the form; without `modelValue` the selection is reset. What was read is forgotten on `clearListCache()`.
- **Waiting and failure** are named by the list itself: in `items`, instead of options, there are «Загрузка…», «Не удалось загрузить список» and «Повторить», or «Нет доступа к списку»; without them Nuxt UI would write «Нет данных». The [bar](errors.md#strip-about-a-failed-read) reports the failure too, but under an open window it is not visible. If you report `failure` yourself, set `ownFailure: true`, and both will stay silent.
- **While the response to the typed text is on its way, Enter selects nothing:** the previous results are on screen, and Enter would take the first row from them, that is, the wrong record. A click on a row the person sees works even then.
- **Searching among the options or taking the first one: use `options`,** it holds only them. **If you build your own from `items`,** keep the whole row (`{ ...item, disabled }`): without `type` and `onSelect` the failure row becomes an ordinary option, and Enter again selects the wrong record.
- The `#item` slot also gets the «Повторить» row: tell it by its `icon`. The status rows themselves are headings (`type: 'label'`), and while they are in the list your own `#empty` is hidden.
- **`ignore-filter` is required:** the endpoint does the search. Without it Nuxt UI will hide the failure words too while the person types, and will write «Совпадений не найдено» itself.
- **`isInitialized`**: `items` holds the response of the list request: it does not turn back to false on reopening and is not raised on a failure.

A select that is always on screen needs `immediate`, `modelValue` and `openRef` bound to `v-model:open`:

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

Without `modelValue` opening resets the selection; without `openRef` the list is never reread. Without `immediate` the select is considered to stand in the `openRef` window: while it is closed, there are no requests.

## Date presets

`/tables/date-presets`, without Vue and `drizzle-orm`: the address carries `datePreset=today`, the server computes the days.

```ts
const bounds = datePreset ? presetBounds(datePreset, tz) : { from: dateFrom, to: dateTo }
dateRangeWhere(orders.createdAt, { ...bounds, kind: { moment: tz } })
```

## Pitfalls

- **`useRoute` — from Nuxt**, not from `vue-router`: the latter already shows the other route while you are leaving the page.
- **The page calls the first load of `useInfiniteRows`** (`onMounted(rows.refresh)`): it reads nothing by itself. It catches changes of `url` and `query` on its own.
- **Echo of your own edit**: after `updateRow` an event waits 0.7 s and reads the head once. If you are sure it is only yours, `suspendInvalidation(700, { drop: true })` discards it (not what [`live`](#live-rows) hears); someone else's edit in this window will stay unnoticed until the next event.
- **Request deadline — 20 s** for everything: retries and body. Only time on screen counts: in a hidden tab a retry waits for the return, and the deadline waits with it. There is only one first-page request at a time: the next one waits for it to end, but after the selection changes no longer than 3 s, and it does not wait out the retry pause of the previous selection (a custom `request` has its own retries and pauses).
- **After a failure, loading more stays silent** until `retry()`. A silent refresh deep in the list updates rows but does not clear the next-page failure.
- **A silent refresh near the top starts the list over** from the first page: rows below it will be loaded from its cursor. Deep in the list, new ones wait in `pendingHeadCount`.
- **Hidden tab**: `refreshHead()` only remembers the event; one refresh happens on return to the tab. You need no visibility check of your own.
- **Your own edit of rows** (`updateRow`, `removeRow`, `addRow`) is stronger than a request in flight: the response for a first page sent before the edit is discarded and read again. After `updateRow`, `refreshHead()` waits 700 ms: an event in this window is not lost but runs at its end.
- **`cacheKey` is who is viewing**: the user and, if the data depends on it, the account. `undefined` means no cache. The key is taken when the request is sent, and a response by whose arrival the key has changed does not go into the cache.
- **`stale`**: the response of the previous selection is on screen, even if empty, and the new one is on the way: do not remove the empty state before the response.
- **Only a person's choice is remembered**: a link and «Назад» change the filters on screen, but not the memory.
- **Two lists on one page.** `sortBy`, `sortOrder` and `search` are in the address without a list name: use `useListAddress` for one of them only; for the second, keep the sorting and search in your own state and pass them into the rows' `query` yourself. Give the second list's filters their own name and an empty address, otherwise the two share memory: `useFilters(definitions, { route: { name: 'order-lines', path: route.path, query: {} } })`. If both write to the address, a foreign `sortBy` (not from `sortKeys`) does not change a list's own sorting.
- **A link to the same table without filters** (a menu item) opens it as from scratch: what was remembered, and without memory, `defaultValue`.
- **A removed filter with `defaultValue` stays removed**: when all are removed, the address has an empty key (`status=`), the memory has `null`. An empty key does not go into the request (`apiFilters`); if you write the address yourself, use `addressFilters`.
- **Unnamed chip value** is «Загрузка...», «Нет в списке» or «Выбрано: 2», but not the id. Pass static `options` that have not arrived yet as an empty array.
- **Filter memory is kept by route name** (`mega-filter-state:<route.name>`), one for all of `/users/:id`. `memoryKey` in `useList` or `useFilters` names it otherwise: a project that kept it by path passes `route.path`.
- Multiple values travel in the address and the request comma-separated: a value containing a comma is not supported.
- **For a preset on a column without time**, use `presetDays(token, zone)` and `kind: 'date'`: `presetBounds` moments are an error there, they would shift the day.
- **`toggleSort`** on the third click restores the order the list opens with.
