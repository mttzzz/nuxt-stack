<script setup lang="ts" generic="Row extends { id: string | number }">
/* THE LIST TABLE on `UTable`. It takes the whole list, so a failure cannot be forgotten: a refusal on the merits stands instead of the rows,
   and an outage goes to the strip (`/query/notice`) while the table keeps looking unanswered. Scroll loading, selection, new rows and the return
   to the opened row are here too; the page keeps columns, cells and the words of an empty list. */

import type { TableRow } from '@nuxt/ui'
import { navigateTo, preloadRouteComponents, useAppConfig } from 'nuxt/app'
import { type Component, computed, h, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import { UButton, UCheckbox, UEmpty, UIcon, UTable } from '#components'

import { createFailureText } from '../errors/index.ts'
import { EmptyListIcon } from '../icons.ts'
import { type DataTableColumn, fitting, sized } from './columns.ts'
import { useListScroll } from './list-scroll.ts'
import type { List } from './list.ts'
import { usePlace } from './place.ts'

defineOptions({ inheritAttrs: false })

/* What each prop means is in data-table.d.vue.ts. */
const {
  list,
  columns,
  caption,
  empty = 'Здесь пока ничего нет',
  to,
  onOpen,
} = defineProps<{
  list: List<Row>
  columns: DataTableColumn<Row>[]
  caption?: string
  empty?: string
  to?: (row: Row) => NonNullable<Parameters<typeof navigateTo>[0]>
  onOpen?: (row: Row) => void
}>()
const selected = defineModel<Row[]>('selected')

const { icons } = useAppConfig().ui
const failureText = createFailureText()
const formatCount = (count: number) => count.toLocaleString('ru')

const { rows, status, stale, isLate, refusal, hasMore, totalItems, pendingHeadCount } = list
const table = useTemplateRef<{ $el: HTMLElement }>('table')
const scroller = () => table.value?.$el
useListScroll(scroller, list)
const isReturning = usePlace(scroller, list)

const isDeep = ref(false)
function onScroll(): void {
  isDeep.value = (scroller()?.scrollTop ?? 0) > 400
}

/* A repeat cannot change these answers: no button, and no «try again» in the words. */
const FINAL_ANSWERS: Record<number, string> = { 401: 'Нет доступа', 403: 'Нет доступа', 404: 'Не найдено' }
const finalAnswer = computed(() => FINAL_ANSWERS[refusal.value?.status ?? 0])
const reason = computed(
  () =>
    refusal.value &&
    failureText(refusal.value, { isWrite: false, fallback: finalAnswer.value ?? 'Попробуйте ещё раз' }),
)

/* The previous rows fade and wait under the bar only when the answer is late; the first load has nothing to show and needs the bar at once. */
const isPale = computed(() => isLate.value || isReturning.value)
const isLoading = computed(() => isReturning.value || list.isLoading.value)

/* The words are about the answer on the screen: while the next one is on its way, the reason stays the previous one. */
const isNarrowed = computed<boolean>((shown) => {
  if (stale.value && shown !== undefined) return shown
  return list.search.value !== '' || Object.keys(list.filters.apiFilters.value).length > 0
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
  meta: { width: '3rem', class: { th: 'relative', td: 'relative' } },
  header: ({ table: api }) =>
    checkbox({
      'aria-label': 'Выбрать все показанные',
      modelValue: api.getIsAllPageRowsSelected() || (api.getIsSomePageRowsSelected() && 'indeterminate'),
      'onUpdate:modelValue': (value: unknown) => api.toggleAllPageRowsSelected(value === true),
    }),
  cell: ({ row }) =>
    checkbox({
      'aria-label': `Выбрать строку ${row.index + 1}`,
      modelValue: row.getIsSelected(),
      'onUpdate:modelValue': (value: unknown) => row.toggleSelected(value === true),
    }),
}
const isSelectable = computed(() => selected.value !== undefined)

/* The table's width in rem, for `from`. Until it is measured — never, in a component test without layout — every column is shown. The
   observer reports before the first paint, so a column that does not fit never flashes. */
const width = ref(Number.POSITIVE_INFINITY)
let resizes: ResizeObserver | undefined
onMounted(() => {
  const element = scroller()
  if (!element) return
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  resizes = new ResizeObserver(() => {
    width.value = element.clientWidth / rem
  })
  resizes.observe(element)
})
onBeforeUnmount(() => resizes?.disconnect())

const shownColumns = computed(() => {
  const kept = fitting(columns, () => width.value)
  return sized(isSelectable.value ? [selectColumn, ...kept] : kept)
})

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
/* The code of the row's page arrives before the click, as for a link. */
function preload(_: Event, row: TableRow<Row> | null): void {
  if (to && row) void preloadRouteComponents(to(row.original))
}
</script>

<template>
  <div
    class="relative flex min-h-0 flex-1 flex-col"
    :class="$attrs.class"
  >
    <UTable
      ref="table"
      v-bind="{ ...$attrs, class: undefined }"
      v-model:row-selection="rowSelection"
      class="@container max-h-dvh min-h-0 flex-1 [overflow-anchor:none] [scrollbar-gutter:stable]"
      :ui="{
        base: 'w-full table-fixed',
        tbody: ['transition-opacity', isPale && 'opacity-50'],
        tr: isClickable && 'data-[selectable=true]:cursor-pointer',
        td: 'whitespace-normal wrap-anywhere',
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
      virtualize
      sticky
      :on-select="isClickable ? onSelect : undefined"
      :on-hover="to ? preload : undefined"
      @scroll.passive="onScroll"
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
          title="Не удалось загрузить"
          :description="reason"
          :actions="
            finalAnswer
              ? []
              : [{ label: 'Повторить', color: 'neutral', variant: 'outline', onClick: () => void list.retry() }]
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
              title="Ничего не нашлось"
              :actions="[{ label: 'Сбросить поиск и фильтры', color: 'neutral', variant: 'outline', onClick: widen }]"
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
              :title="empty"
            />
          </slot>
        </template>
      </template>
    </UTable>

    <div role="status">
      <div
        v-if="rows.length > 0 || selected?.length"
        class="border-default text-muted flex flex-wrap items-center justify-center gap-x-4 border-t px-3 py-1.5 text-xs"
      >
        <span
          v-if="selected?.length"
          class="text-default flex items-center gap-1"
        >
          Выбрано {{ formatCount(selected.length) }}
          <slot
            name="selected"
            :rows="selected"
          />
          <UButton
            size="xs"
            variant="link"
            label="Снять выбор"
            @click="selected = []"
          />
        </span>
        <span
          v-if="rows.length > 0"
          class="flex items-center gap-1"
        >
          <template v-if="refusal">
            Не удалось загрузить дальше. {{ reason }}
            <UButton
              v-if="!finalAnswer"
              size="xs"
              variant="link"
              label="Повторить"
              @click="list.retry()"
            />
          </template>
          <template v-else>
            <UIcon
              v-if="status === 'fetching-more'"
              :name="icons.loading"
              class="animate-spin"
            />
            {{ hasMore ? 'Показано' : 'Всего' }} {{ formatCount(rows.length) }}
            <template v-if="hasMore && totalItems !== undefined">из {{ formatCount(totalItems) }}</template>
          </template>
        </span>
      </div>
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
        :label="`Новых: ${formatCount(pendingHeadCount)}`"
        @click="list.applyPendingHead()"
      />
    </div>
    <UButton
      v-if="isDeep"
      size="lg"
      color="neutral"
      class="absolute right-4 bottom-14 z-1 rounded-full shadow-lg"
      :icon="icons.arrowUp"
      aria-label="Наверх"
      @click="scroller()?.scrollTo({ top: 0, behavior: 'smooth' })"
    />
  </div>
</template>
