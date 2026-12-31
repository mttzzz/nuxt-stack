<script setup lang="ts" generic="Row extends { id: string | number }">
/* THE LIST TABLE on `UTable`. It takes the whole list, so a failure cannot be forgotten: a refusal on the merits stands instead of the rows,
   and an outage goes to the strip (`/query/notice`) while the table keeps looking unanswered. Scroll loading, selection, new rows and the return
   to the opened row are here too; the page keeps columns, cells and the words of an empty list. */

import type { TableRow } from '@nuxt/ui'
import { navigateTo, preloadRouteComponents, useAppConfig } from 'nuxt/app'
import {
  type Component,
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'

import { UButton, UCheckbox, UEmpty, UIcon, UTable } from '#components'

import { createFailureText } from '../errors/index.ts'
import { say } from '../words/tables/index.ts'
import { type DataTableColumn, fitting, sized } from './columns.ts'
import { type FilterDefinition, type FilterValue, serializeFilter } from './filters.ts'
import { EmptyListIcon } from './icons.ts'
import { useListScroll } from './list-scroll.ts'
import type { List } from './list.ts'
import { usePlace } from './place.ts'

defineOptions({ inheritAttrs: false })

/* What each prop means is in data-table.d.vue.ts. */
const { list, columns, caption, empty, to, onOpen, columnPinning } = defineProps<{
  list: List<Row>
  columns: DataTableColumn<Row>[]
  caption?: string
  empty?: string
  to?: (row: Row) => NonNullable<Parameters<typeof navigateTo>[0]>
  onOpen?: (row: Row) => void
  columnPinning?: { left?: string[]; right?: string[] }
}>()
const selected = defineModel<Row[]>('selected')

const { icons } = useAppConfig().ui
const failureText = list.failureText ?? createFailureText()
const formatCount = (count: number) => count.toLocaleString(say.language)

const { rows, status, stale, isLate, refusal, hasMore, totalItems, pendingHeadCount } = list
const root = useTemplateRef('root')
const table = useTemplateRef<{ $el: HTMLElement }>('table')
const scroller = () => table.value?.$el
useListScroll(scroller, list)
const isReturning = usePlace(scroller, list)

const isDeep = ref(false)
function onScroll(): void {
  isDeep.value = (scroller()?.scrollTop ?? 0) > 400
  tellEdges()
}

/* A repeat cannot change these answers: no button, and no «try again» in the words. */
const finalAnswer = computed(() => {
  const code = refusal.value?.status
  if (code === 404) return say.notFound
  return code === 401 || code === 403 ? say.noAccess : undefined
})
const reason = computed(
  () => refusal.value && failureText(refusal.value, { isWrite: false, fallback: finalAnswer.value ?? say.tryAgain }),
)

/* The previous rows fade and wait under the bar only when the answer is late; the first load has nothing to show and needs the bar at once. */
const isPale = computed(() => isLate.value || isReturning.value)
const isLoading = computed(() => isReturning.value || list.isLoading.value)

/* A filter the page set itself is not one the person narrowed the list by; nor is the order of the ticked values. */
const paramsOf = (definition: FilterDefinition, value: FilterValue | undefined): string =>
  // oxlint-disable-next-line unicorn/no-array-sort -- `toSorted` is missing in iOS Safari the package still runs on
  JSON.stringify(serializeFilter(definition, Array.isArray(value) ? [...value].sort() : value))
function isChosen(definition: FilterDefinition): boolean {
  const now = paramsOf(definition, list.filters.activeFilters[definition.key])
  return now !== '{}' && now !== paramsOf(definition, definition.defaultValue)
}
/* The words are about the answer on the screen: while the next one is on its way, the reason stays the previous one. */
const isNarrowed = computed<boolean>((shown) => {
  if (stale.value && shown !== undefined) return shown
  return list.search.value !== '' || list.filters.definitions.some(isChosen)
})
/* Not `resetFilters`: it would bring back the default filter, under which nothing was found. */
const OWN_SLOTS = ['empty', 'nothing-found', 'selected']
function widen(): void {
  list.search.value = ''
  for (const key of Object.keys(list.filters.activeFilters)) list.filters.removeFilter(key)
}

/* `h(UCheckbox, …)` breaks a project's type check: «union type that is too complex» (TS2590). */
const Checkbox: Component = UCheckbox
/* The label covers the whole cell: a near miss of the checkbox would open the row. */
const checkbox = (props: Record<string, unknown>) =>
  h('label', { class: 'absolute inset-0 flex items-center justify-center' }, h(Checkbox, props))
const selectColumn: DataTableColumn<Row> = {
  id: 'select',
  meta: { width: '2.5rem', class: { th: 'relative', td: 'relative' } },
  header: ({ table: api }) =>
    checkbox({
      'aria-label': say.selectAll,
      modelValue: api.getIsAllPageRowsSelected() || (api.getIsSomePageRowsSelected() && 'indeterminate'),
      'onUpdate:modelValue': (value: unknown) => api.toggleAllPageRowsSelected(value === true),
    }),
  cell: ({ row }) =>
    checkbox({
      'aria-label': say.selectRow(row.index + 1),
      modelValue: row.getIsSelected(),
      'onUpdate:modelValue': (value: unknown) => row.toggleSelected(value === true),
    }),
}
const isSelectable = computed(() => selected.value !== undefined)

/* Columns wider than the table go past its edge, and on a laptop nothing shows there is more to scroll to: said once, in development. */
let isTold = false
function tellOverflow(element: HTMLElement): void {
  if (isTold || !matchMedia('(min-width: 64rem)').matches || element.scrollWidth <= element.clientWidth) return
  isTold = true
  // oxlint-disable-next-line no-console -- for the developer, in development only: nothing else shows the columns past the edge
  console.warn(
    `[nuxt-stack] DataTable${caption ? ` «${caption}»` : ''}: columns take ${String(element.scrollWidth)} px of ${String(element.clientWidth)}, the last ones are past the edge — lower their width or minWidth, or leave some out with from (docs/tables.md)`,
  )
}

/* Which edges of the table hide columns. Attributes, not state: a render of all the rows has no place in a scroll frame. */
const box = useTemplateRef('box')
/* How much wider than their place the columns are, px. Kept, so that a scroll frame reads the position alone. */
let excess = 0
function tellEdges(): void {
  const left = scroller()?.scrollLeft ?? 0
  box.value?.toggleAttribute('data-more-left', left > 1)
  box.value?.toggleAttribute('data-more-right', left < excess - 1)
}
/* The keyboard brings a control into view up to the very edge, which is under the shade, or under the pinned column. Not `scroll-padding`: with
   it the browsers drag the table along when a button of the pinned column itself takes the focus. */
const SHADE = 16
function onFocusIn({ target }: FocusEvent): void {
  const element = scroller()
  const cell = (target as Element).closest<HTMLElement>('th, td')
  if (!element || !cell || cell.dataset.pinned === 'right' || !(target as Element).matches(':focus-visible')) return
  const item = (target as Element).getBoundingClientRect()
  const { left } = element.getBoundingClientRect()
  const right =
    element.querySelector('th[data-pinned=right]')?.getBoundingClientRect().left ?? left + element.clientWidth
  /* Rounded outwards: a scroll offset is whole in Safari. */
  element.scrollLeft +=
    Math.max(0, Math.ceil(item.right - right + SHADE)) || Math.min(0, Math.floor(item.left - left - SHADE))
}

/* A phone on its side: the floor keeps two rows in sight under something tall. It needs a box around that scrolls: in any other the last rows
   would be past its edge for good. Not in the observer below: a height changed there resizes the table again in the same frame. */
const lowScreen = matchMedia('(max-height: 30rem) and (orientation: landscape)')
const hasFloor = ref(false)
function tellFloor(): void {
  let outer = root.value?.parentElement
  while (outer && getComputedStyle(outer).overflowY === 'visible') outer = outer.parentElement
  hasFloor.value = lowScreen.matches && (!outer || ['auto', 'scroll'].includes(getComputedStyle(outer).overflowY))
}
onMounted(() => {
  tellFloor()
  lowScreen.addEventListener('change', tellFloor)
})
onBeforeUnmount(() => lowScreen.removeEventListener('change', tellFloor))

/* The table's width in rem, for `from`. Until it is measured — never, in a component test without layout — every column is shown. The
   observer reports before the first paint, so a column that does not fit never flashes. */
const width = ref(Number.POSITIVE_INFINITY)
/* The width of the last column in rem while the columns are wider than the table, 0 while they fit. */
const lastWidth = ref(0)
let resizes: ResizeObserver | undefined
onMounted(() => {
  const element = scroller()
  if (!element) return
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const head = element.querySelector('thead')
  resizes = new ResizeObserver(() => {
    width.value = element.clientWidth / rem
    const gutter = element.offsetWidth - element.clientWidth
    const isWide = element.scrollWidth - element.clientWidth > 1
    /* Chromium scrolls into the gutter of a bar the package has hidden: the end comes that much earlier. */
    excess = isWide ? element.scrollWidth - element.offsetWidth : 0
    lastWidth.value = isWide ? (head?.querySelector<HTMLElement>('th:last-child')?.offsetWidth ?? 0) / rem : 0
    tellEdges()
    /* A bar that takes room stands right of the columns, and the shade before it. */
    box.value?.style.setProperty('--gutter', `${gutter}px`)
    /* Columns that do not fit `from` leave on the next render: measured after it. */
    if (process.env.NODE_ENV !== 'production') void nextTick(() => tellOverflow(element))
  })
  resizes.observe(element)
  /* As wide as the columns: they change without the table changing its place. */
  if (head) resizes.observe(head)
})
onBeforeUnmount(() => resizes?.disconnect())

const shownColumns = computed(() => {
  const kept = fitting(columns, () => width.value)
  return sized(isSelectable.value ? [selectColumn, ...kept] : kept)
})

/* The buttons of a row stay in view while the other columns scroll. Only while they scroll: a table that fits is left alone. A column that
   takes more of the table than this would leave too little for the rest, so it scrolls away with them. */
const PINNED_SHARE = 0.4
const pinning = computed(() => {
  if (columnPinning) return columnPinning
  const isPinned =
    lastWidth.value > 0 && lastWidth.value <= width.value * PINNED_SHARE && shownColumns.value.at(-1)?.id === 'actions'
  return isPinned ? { right: ['actions'] } : {}
})

/* Rows are of the project's height: those not drawn yet count as the average of the drawn ones, or the end of the list is not where the
   scrollbar says and the next page is never asked for. */
const rowHeight = shallowRef(65)
let average = 0
let learning: number | undefined
/* Rows are measured inside a ResizeObserver: a re-render there would resize them again in the same frame, which the browser reports as an
   error. */
function learn(): void {
  learning = undefined
  rowHeight.value = Math.round(average)
}
function measureRow(element: Element, entry?: ResizeObserverEntry): number {
  const height = entry?.borderBoxSize?.[0]?.blockSize ?? (element as HTMLElement).offsetHeight
  if (height > 0) {
    average = average === 0 ? height : average + (height - average) / 10
    if (Math.abs(average - rowHeight.value) > rowHeight.value / 10) learning ??= requestAnimationFrame(learn)
  }
  return height
}
/* A new object each time: `UTable` then counts every row anew, those not drawn too. */
const virtualize = computed(() => ({ estimateSize: rowHeight.value, measureElement: measureRow }))

/* The selection keeps the rows themselves: there is nowhere else to take the sum of a row that left the screen. */
const rowSelection = computed({
  get: () => Object.fromEntries((selected.value ?? []).map(({ id }) => [id, true])),
  set(chosen: Record<string, boolean>) {
    const known = new Map([...(selected.value ?? []), ...rows.value].map((row) => [String(row.id), row]))
    selected.value = [...known.values()].filter(({ id }) => chosen[id])
  },
})
watch(rows, (shown) => {
  const known = selected.value
  if (!known?.length) return
  const fresh = new Map(shown.map((row) => [row.id, row]))
  const next = known.map((row) => fresh.get(row.id) ?? row)
  if (next.some((row, index) => row !== known[index])) selected.value = next
})
/* A row that left the list leaves the selection too, or its sum counts a row that is not there. */
onScopeDispose(
  list.onRemoved((isGone) => {
    if (selected.value?.some(isGone)) selected.value = selected.value.filter((row) => !isGone(row))
  }),
)

const isClickable = computed(() => to !== undefined || onOpen !== undefined || isSelectable.value)
function open(row: Row, isNewTab: boolean): void {
  if (to) void navigateTo(to(row), isNewTab ? { open: { target: '_blank' } } : {})
  else onOpen?.(row)
}
/* A click also ends a text selection, and a click on selected text has not cleared it yet: what matters is whether it grew during this press. */
let selectedText = ''
function onSelect(event: Event, row: TableRow<Row>): void {
  const { shiftKey, altKey, ctrlKey, metaKey } = event as MouseEvent
  const text = String(getSelection())
  if (shiftKey || altKey || (event.type === 'click' && text !== '' && text !== selectedText)) return
  if (to || onOpen) open(row.original, ctrlKey || metaKey)
  else row.toggleSelected()
}
/* `UTable` does not notice a wheel click, and Windows would take pressing the wheel as scrolling. */
function onMouse(event: MouseEvent): void {
  if (event.type === 'mousedown') selectedText = String(getSelection())
  const target = event.target as Element
  if (event.button !== 1 || !to || target.closest('a, button, input, label, select, textarea')) return
  const row = rows.value[Number(target.closest<HTMLElement>('tr[data-index]')?.dataset.index)]
  if (row === undefined) return
  event.preventDefault()
  if (event.type === 'auxclick') open(row, true)
}
/* A smooth scroll (a native Home or End, `behavior: 'smooth'`) stops halfway: the first measurement of each row it passes rewrites the scroll
   position. The ends are reached by a jump. */
function onHomeOrEnd(event: KeyboardEvent): void {
  const element = scroller()
  if (!element || (event.target as Element).matches('input, textarea, select, [contenteditable]')) return
  event.preventDefault()
  element.scrollTop = event.key === 'Home' ? 0 : element.scrollHeight
}
/* The code of the row's page arrives before the click, as for a link. */
function preload(_: Event, row: TableRow<Row> | null): void {
  if (to && row) void preloadRouteComponents(to(row.original))
}
</script>

<template>
  <div
    ref="root"
    class="nuxt-stack-table relative flex flex-1 flex-col"
    :class="[hasFloor ? 'min-h-56' : 'min-h-0', $attrs.class]"
  >
    <div
      ref="box"
      class="nuxt-stack-table-box"
      :class="{ pinned: pinning.right?.length, buttons: shownColumns.at(-1)?.id === 'actions' }"
    >
      <UTable
        ref="table"
        v-bind="{ ...$attrs, class: undefined }"
        v-model:row-selection="rowSelection"
        class="@container max-h-dvh min-h-24 flex-1 [overflow-anchor:none] [scrollbar-gutter:stable]"
        :ui="{
          base: 'w-full table-fixed',
          tbody: ['transition-opacity', isPale && 'opacity-50'],
          tr: isClickable && 'data-[selectable=true]:cursor-pointer',
          /* Long words are cut in the columns' cells only: inherited by the expanded row, it would break a chart's labels letter by letter. */
          td: 'whitespace-normal [tr[data-index]>&]:wrap-anywhere',
        }"
        tabindex="0"
        role="region"
        :aria-label="caption"
        :caption="caption"
        :data="rows"
        :columns="shownColumns"
        :get-row-id="(row: Row) => String(row.id)"
        :loading="isLoading"
        :watch-options="{ deep: false }"
        :virtualize="virtualize"
        sticky
        :column-pinning="pinning"
        :on-select="isClickable ? onSelect : undefined"
        :on-hover="to ? preload : undefined"
        @scroll.passive="onScroll"
        @focusin="onFocusIn"
        @keydown.home.exact="onHomeOrEnd"
        @keydown.end.exact="onHomeOrEnd"
        @mousedown="onMouse"
        @auxclick="onMouse"
      >
        <template
          v-for="name in Object.keys($slots).filter((slot) => !OWN_SLOTS.includes(slot))"
          #[name]="scope"
        >
          <slot
            :name="name"
            v-bind="scope"
          />
        </template>

        <!-- The previous answer was empty and the next one is late: `UTable` asks for `loading` already, but the same has to be said. -->
        <template
          v-for="slot in ['empty', 'loading']"
          #[slot]
        >
          <UEmpty
            v-if="refusal"
            role="alert"
            variant="naked"
            size="sm"
            :icon="icons.warning"
            :title="say.failed"
            :description="reason"
            :actions="
              finalAnswer
                ? []
                : [{ label: say.again, color: 'neutral', variant: 'outline', onClick: () => void list.retry() }]
            "
          />
          <!-- A stubbed `UTable` may ask for the empty words during an outage: they speak about answers only. -->
          <template v-else-if="stale || (slot === 'empty' && status !== 'error')">
            <slot
              v-if="isNarrowed"
              name="nothing-found"
              :reset="widen"
            >
              <UEmpty
                variant="naked"
                size="sm"
                :icon="icons.search"
                :title="say.nothingFound"
                :actions="[{ label: say.clearSearch, color: 'neutral', variant: 'outline', onClick: widen }]"
              />
            </slot>
            <slot
              v-else
              name="empty"
            >
              <UEmpty
                variant="naked"
                size="sm"
                :icon="EmptyListIcon"
                :title="empty ?? say.empty"
              />
            </slot>
          </template>
        </template>
      </UTable>
    </div>

    <div
      class="text-muted flex items-center justify-center gap-x-4 text-xs"
      :class="(rows.length > 0 || selected?.length) && 'border-default border-t px-3 py-1.5'"
    >
      <div
        role="status"
        class="flex flex-wrap items-center justify-center gap-x-4"
      >
        <span
          v-if="selected?.length"
          class="text-default flex items-center gap-1"
        >
          {{ say.selected }} {{ formatCount(selected.length) }}
          <slot
            name="selected"
            :rows="selected"
          />
          <UButton
            size="xs"
            variant="link"
            :label="say.unselect"
            @click="selected = []"
          />
        </span>
        <span
          v-if="rows.length > 0"
          class="flex items-center gap-1"
        >
          <template v-if="refusal">
            {{ say.failedNext }} {{ reason }}
            <UButton
              v-if="!finalAnswer"
              size="xs"
              variant="link"
              :label="say.again"
              @click="list.retry()"
            />
          </template>
          <template v-else>
            <UIcon
              v-if="status === 'fetching-more'"
              :name="icons.loading"
              class="animate-spin"
            />
            {{ hasMore ? say.shown : say.total }} {{ formatCount(rows.length) }}
            <template v-if="hasMore && totalItems !== undefined">{{ say.of }} {{ formatCount(totalItems) }}</template>
          </template>
        </span>
      </div>
      <!-- In the footer, not over the rows: over them it takes the presses meant for a row menu. -->
      <UButton
        v-if="isDeep"
        size="xs"
        variant="link"
        class="py-0"
        :icon="icons.arrowUp"
        :label="say.toTop"
        @click="scroller()?.scrollTo({ top: 0 })"
      />
    </div>

    <div
      role="status"
      class="absolute inset-x-0 top-12 z-1 flex h-0 items-start justify-center"
    >
      <UButton
        v-if="pendingHeadCount > 0"
        size="sm"
        class="rounded-full shadow-lg"
        :icon="icons.arrowUp"
        :label="say.fresh(formatCount(pendingHeadCount))"
        @click="list.applyPendingHead()"
      />
    </div>
  </div>
</template>

<style scoped>
.nuxt-stack-table {
  --row-button: 2rem;
}

.nuxt-stack-table-box {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 6rem;
  max-height: 100dvh;
  isolation: isolate;
}

/* THE EDGE THAT HIDES COLUMNS: between two columns nothing is cut, and the table looks whole. The colour is that of a line, so a dark page
   has it too. Left of a pinned column the shade belongs to its cells: an expanded row and the room under the last row have no such column. */
.nuxt-stack-table-box::before,
.nuxt-stack-table-box::after,
.nuxt-stack-table-box :deep(:not([data-pinned='right']) + [data-pinned='right']::after) {
  content: '';
  position: absolute;
  z-index: 2;
  inset-block: 0;
  width: 16px;
  background: linear-gradient(to left, var(--ui-border-accented), transparent);
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.15s;
}

.nuxt-stack-table-box::before {
  left: 0;
  rotate: 180deg;
}

.nuxt-stack-table-box::after {
  right: var(--gutter, 0px);
}

.nuxt-stack-table-box :deep(:not([data-pinned='right']) + [data-pinned='right']::after) {
  right: 100%;
}

.nuxt-stack-table-box[data-more-left]::before,
.nuxt-stack-table-box[data-more-right]:not(.pinned)::after,
.nuxt-stack-table-box[data-more-right] :deep([data-pinned='right']::after) {
  opacity: 0.7;
}

/* A pinned cell hides what passes under it and has the colour of its row on top: hovered, chosen or the project's own. */
.nuxt-stack-table-box :deep([data-pinned='right']) {
  background-color: inherit;
  background-image: linear-gradient(var(--ui-bg), var(--ui-bg));
}

.nuxt-stack-table-box :deep(td[data-pinned='right'])::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  background-color: inherit;
}

/* `actionsColumn`. The height of the row stays that of its text. */
.nuxt-stack-table-box :deep(.nuxt-stack-row-buttons) {
  padding: 0.375rem 0.5rem;
  text-align: end;
}

.nuxt-stack-table-box :deep(.nuxt-stack-row-buttons > :is(a, button) + :is(a, button)) {
  margin-inline-start: 0.25rem;
}

@media (pointer: coarse) {
  .nuxt-stack-table {
    --row-button: 2.5rem;
  }

  .nuxt-stack-table-box :deep(.nuxt-stack-row-buttons :is(a, button)[data-slot='base']) {
    justify-content: center;
    min-width: var(--row-button);
    min-height: var(--row-button);
  }

  /* A button that stands alone in a column the project has made itself keeps its look and takes a press around it: a miss opens the row. Not two:
     in a narrow cell the second stands under the first, and one would take the presses of the other. */
  .nuxt-stack-table-box.buttons
    :deep(
      tr[data-index]
        > td:last-child:not([colspan], :has(:is(a, button) ~ :is(a, button)))
        :is(a, button)[data-slot='base']
    ) {
    position: relative;

    &::after {
      content: '';
      position: absolute;
      inset: min(0px, (100% - 2.5rem) / 2);
    }
  }
}
</style>
