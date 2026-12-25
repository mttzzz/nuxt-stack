# Таблицы и фильтры на экране

Список страницы — это `useList` (строки, выборка в адресе и фильтры одним объектом) и `DataTable`, который его рисует. Всё это есть и порознь:
`useInfiniteRows`, `useListAddress`, `useFilters`, `useListScroll` — для ленты, галереи и доски. К ним — панель фильтров и заголовок с сортировкой на
Nuxt UI, поиск в селекте формы, пресеты дат. Сессию, сокет и vue-query пакет не импортирует.

## Таблица списка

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
  route: useRoute(), // из Nuxt
  router: useRouter(),
  url: '/api/orders', // ручка defineListHandler
  defaultSort: { by: 'createdAt', order: 'desc' },
  filters,
  cacheKey: () => session.user?.id,
})
onOrderChanged(() => void list.refreshHead()) // событие проекта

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

Нужны `@nuxt/ui` и `id` у каждой строки. Чем список ограничен страницей, а не человеком (`partnerId`, `limit`), — в `scope: () => ({ … })`: уходит в
запрос, а в адрес и фильтры нет.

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
- **A tab from the start:** `tabInitial` is the tab while the address names none, so the first read and the first-page cache are already its own. The
  address names the tab only when it differs; «all» (`''` or `null`) is written as `?kind=`.
- **Новая выборка:** прежние строки ждут ответа на экране и бледнеют, только если он задержался (`list.isLate`). `list.isLoading` is what the table
  waits on — a late answer or the first one, an outage included: give it to the spinner of a search field beside the table.
- **Высота — от страницы:** таблица занимает остаток колонки (`flex flex-col min-h-0`) и листается сама; без него — не выше экрана.
- **Ширина колонки** — в `meta`: своя (`width`) — дате, числу, кнопкам, доля остатка (`weight`, не уже `minWidth`) — тексту. От содержимого не зависит, и
  при догрузке колонки стоят. Не поместился текст — переносится; дате со временем хватает `150px`, а числу, которое рвать нельзя, поставьте
  `class: { td: 'whitespace-nowrap' }`. Не поместились колонки — таблица листается вбок.
- **Words stay whole** while they fit the column: `minWidth` is `11rem` by default, room for a word of about 17 letters. A longer word, an e-mail or a
  number is broken inside its own column and never runs under the next one; give such a column a larger `minWidth` to keep it on one line.
- **A column for wider screens:** `meta: { from: 'sm' }` (`md`, `lg`, `xl`, `2xl`) shows it once the table is that wide — Tailwind's breakpoints,
  measured on the table, so a panel on a laptop counts as narrow. The rest take its room.
- **Строка** ведёт на страницу (`to`; с Ctrl и колесом — в новой вкладке) или открывает панель (`@open`). Ссылки, кнопки и поля внутри неё — сами по
  себе: `@click.stop` им не нужен. Выделение текста строку не открывает.
- **Выбор** (`v-model:selected`) — сами строки, и те, что ушли с экрана после поиска или сортировки: сумму считайте по ним в слоте `#selected`. Удалённую
  строку уберите из выбора сами. Нет ни `to`, ни `@open` — строку отмечает и щелчок по ней.
- **«Назад» и «Вперёд»** возвращают к той же строке, даже если она глубже первой страницы; ссылка из меню и F5 открывают список с начала.
- **Вид** — тема `ui.table` проекта и `meta.class` колонки. Цвет строки — `meta` таблицы, раскрытая строка — `v-model:expanded` и слот `#expanded`, как у
  `UTable`.
- **Другому списку в той же таблице** дайте другой `key`: сам `list` таблица берёт один раз.
- **В странице только строки у экрана**: поиск браузера (Ctrl+F) остальных не найдёт.
- **Для тестов:** листается `getByRole('region', { name: 'Заказы' })` (`caption`), строка — `tr[data-index]`, плашка новых — кнопка «Новых: 3».

## Части порознь

Лента или галерея вместо таблицы:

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
`applyPendingHead()`, `suspendInvalidation(ms, { drop? })`, `nearTop`. Читает `$fetch` с повторами `retryRead`; свой транспорт —
`request(url, { query, signal })`. Выход и смена аккаунта — `clearListCache()`.

Своя плашка «N новых»: человек вернулся к верху — строки встают сами, `pendingHeadCount` сразу 0. Если плашка гаснет с анимацией, показывайте по
нему только её саму, а в тексте держите последнее ненулевое число: иначе она уходит со словами «0 новых».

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
- **Первую загрузку `useInfiniteRows` зовёт страница** (`onMounted(rows.refresh)`): сам он ничего не читает. Смену `url` и `query` он ловит сам.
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
- **Память фильтров — по имени маршрута** (`mega-filter-state:<route.name>`), одна на все `/users/:id`.
- Несколько значений едут в адрес и запрос через запятую: значение с запятой не поддерживается.
- **Пресет на колонке без времени** — `presetDays(token, zone)` и `kind: 'date'`: моменты `presetBounds` там — ошибка, они сдвинули бы день.
- **`toggleSort`** на третьем щелчке возвращает порядок, с которым список открывается.
