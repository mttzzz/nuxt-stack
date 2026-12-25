<script setup lang="ts">
/* РЕДАКТОР СПИСКА: мультивыбор из готовых вариантов фильтра или из поиска по ручке (`search` живёт в чипе). */

import { useAppConfig } from 'nuxt/app'
import { computed, ref, toValue, useTemplateRef } from 'vue'

import { UButton, UListbox } from '#components'

import type { MissingName, SelectOption } from './filters.ts'
import { keepHighlight } from './keep-highlight.ts'
import { isByHand, type SingleSelectSearch } from './select-search.ts'
import type { FilterToken, Filters } from './use-filters.ts'

const { token, filters, search } = defineProps<{
  token: FilterToken
  filters: Filters
  search?: SingleSelectSearch<string | number>
}>()

const { icons } = useAppConfig().ui
const panel = useTemplateRef<HTMLElement>('panel')
const term = search?.searchTerm ?? ref('')
const onLeave = keepHighlight(panel, term)

const selected = computed(() => (Array.isArray(token.value) ? token.value : []))
/* Из адреса значения приходят строками, а в вариантах бывают числами: сверяем как строки. */
const ids = computed(() => new Set(selected.value.map(String)))
const isRetrying = ref(false)
/* Пока едет ответ на набранное, прежний список не показываем: он не про то. Без набранного он известен и стоит сразу. */
const isLoading = computed(
  () =>
    isRetrying.value ||
    (search !== undefined && (search.isLoading.value || (search.isSearching.value && term.value !== ''))),
)
/* На время повтора слова и кнопка остаются на местах: второй щелчок пришёлся бы на вариант, который встал на её место, или мимо окна. */
const refusal = computed(() =>
  isRetrying.value ? 'server' : isLoading.value ? undefined : search?.failure.value?.kind,
)
const isForbidden = computed(() => refusal.value === 'forbidden' || refusal.value === 'unauthorized')

function toggle(event: Event, value: string | number, label: string | undefined): void {
  /* Набранное ещё не спросили, на экране прежний список: Enter взял бы его первую строку вслепую. */
  if (search?.isCurrent.value === false && !isByHand(event)) return
  /* Название уже известно: без него чип спросил бы его у сервера ещё раз. */
  if (search && label !== undefined) filters.updateLabelCache(token.key, value, label)
  filters.toggleFilterValue(token.key, value)
}

function found(): readonly SelectOption[] {
  if (search) return isRetrying.value ? [] : search.options.value
  return token.definition.type === 'select' ? (toValue(token.definition.options) ?? []) : []
}

const UNNAMED: Record<MissingName, string> = {
  pending: 'Загрузка…',
  absent: 'Нет в списке',
  unknown: 'Не загружено',
}

const items = computed(() => {
  const options = found()
  const listed = new Set(options.map(({ value }) => String(value)))
  const names = filters.labelCache[token.key] ?? {}
  const unnamed = UNNAMED[search ? token.missingName : 'absent']
  /* Выбранное, которого нет в списке, — первым: иначе его не снять. Пока готовых вариантов нет вовсе, «нет в списке» было бы неправдой. */
  const outside = search || options.length > 0 ? selected.value.filter((value) => !listed.has(String(value))) : []
  return [
    ...outside.map((value) => ({
      value,
      label: names[String(value)] ?? unnamed,
      onSelect: (event: Event) => toggle(event, value, undefined),
    })),
    ...options.map(({ value, label }) => ({
      value,
      label,
      onSelect: (event: Event) => toggle(event, value, label),
    })),
  ]
})
const picked = computed(() => items.value.filter(({ value }) => ids.value.has(String(value))).map(({ value }) => value))

/* Нажатая кнопка исчезает: фокус — обратно в поиск. */
function clear(): void {
  panel.value?.querySelector('input')?.focus()
  filters.updateFilter(token.key, [])
}

async function retry(): Promise<void> {
  panel.value?.querySelector('input')?.focus()
  isRetrying.value = true
  const hold = new Promise((resolve) => {
    setTimeout(resolve, 500)
  })
  await Promise.all([search!.retry(), hold])
  isRetrying.value = false
}
</script>

<template>
  <div
    ref="panel"
    class="options"
  >
    <UListbox
      v-model:search-term="term"
      size="sm"
      multiple
      autofocus
      value-key="value"
      :aria-label="token.label"
      :items="items"
      :model-value="picked"
      :ignore-filter="search !== undefined"
      :loading="isLoading"
      :filter="{ placeholder: 'Поиск...', icon: icons.search }"
      @leave="onLeave"
    >
      <template #item-label="{ item }">
        <span :data-testid="`mega-filter-value-${token.key}-${item.value}`">{{ item.label }}</span>
      </template>
      <!-- Пустой слот Vue заменил бы заводскими словами. -->
      <template #empty>
        <span v-if="refusal === undefined">Ничего не найдено</span>
        <span v-else />
      </template>
      <template #loading>Загрузка…</template>
    </UListbox>
    <p
      v-if="search?.hasMore.value && refusal === undefined && !isLoading"
      class="more"
    >
      Показаны первые {{ found().length }}, остальное найдёт поиск
    </p>
    <div
      v-if="refusal !== undefined"
      class="failure"
      role="alert"
    >
      <span>{{ isForbidden ? 'Нет доступа к списку' : 'Не удалось загрузить список' }}</span>
      <UButton
        v-if="!isForbidden"
        size="xs"
        color="neutral"
        variant="subtle"
        label="Повторить"
        :loading="isRetrying"
        :icon="icons.reload"
        @click="retry"
      />
    </div>
    <div
      v-if="selected.length > 0"
      class="clear"
    >
      <UButton
        block
        size="xs"
        color="neutral"
        variant="ghost"
        :label="`Очистить выбор (${selected.length})`"
        @click="clear"
      />
    </div>
  </div>
</template>

<style scoped>
.options {
  width: 16rem;
  max-width: calc(100vw - 1rem);
}

.options > :deep([data-slot='root']) {
  border-radius: 0;
  box-shadow: none;
  outline: none;
}

.options :deep([data-slot='content']) {
  max-height: min(24rem, calc(var(--reka-popover-content-available-height, 100vh) - 6rem));
}

/* Названия бывают одинаковы до последних слов: обрезанные не различить. */
.options :deep([data-slot='itemLabel']) {
  overflow: visible;
  white-space: normal;
  overflow-wrap: anywhere;
}

.more {
  margin: 0;
  padding: 0.375rem 0.625rem;
  border-top: 1px solid var(--ui-border);
  color: var(--ui-text-muted);
  font-size: 0.75rem;
}

.failure {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem;
  color: var(--ui-error);
  font-size: 0.75rem;
  text-align: center;
}

.clear {
  padding: 0.25rem;
  border-top: 1px solid var(--ui-border);
}
</style>
