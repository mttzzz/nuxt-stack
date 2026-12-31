<script setup lang="ts">
/* LIST EDITOR: multi-select from the filter's predefined options or from an endpoint search (`search` is kept in the chip). */

import { useAppConfig } from 'nuxt/app'
import { computed, ref, toValue, useTemplateRef } from 'vue'

import { UButton, UListbox } from '#components'

import { hasKeys } from '../has-keys.ts'
import { say } from '../words/tables/index.ts'
import type { SelectOption } from './filters.ts'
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
/* Values from the URL come as strings, while in the options they can be numbers: we compare them as strings. */
const ids = computed(() => new Set(selected.value.map(String)))
const isRetrying = ref(false)
/* While the response for the typed text is in flight, the previous list is hidden: it is not about
   that text. Without typed text the list is known and shown immediately. */
const isLoading = computed(
  () =>
    isRetrying.value ||
    (search !== undefined && (search.isLoading.value || (search.isSearching.value && term.value !== ''))),
)
/* During a retry the message and the button stay in place: a second click would land
   on the option that took the button's place, or outside the popup. */
const refusal = computed(() =>
  isRetrying.value ? 'server' : isLoading.value ? undefined : search?.failure.value?.kind,
)
const isForbidden = computed(() => refusal.value === 'forbidden' || refusal.value === 'unauthorized')

function toggle(event: Event, value: string | number, label: string | undefined): void {
  /* The typed text has not been queried yet, the previous list is on screen: Enter would blindly pick its first row. */
  if (search?.isCurrent.value === false && !isByHand(event)) return
  /* The name is already known: without this the chip would ask the server for it again. */
  if (search && label !== undefined) filters.updateLabelCache(token.key, value, label)
  filters.toggleFilterValue(token.key, value)
}

function found(): readonly SelectOption[] {
  if (search) return isRetrying.value ? [] : search.options.value
  return token.definition.type === 'select' ? (toValue(token.definition.options) ?? []) : []
}

const items = computed(() => {
  const options = found()
  const listed = new Set(options.map(({ value }) => String(value)))
  const names = filters.labelCache[token.key] ?? {}
  const unnamed = { pending: say.loading, absent: say.absent, unknown: say.unread }[
    search ? token.missingName : 'absent'
  ]
  /* Selected values missing from the list go first: otherwise they could not be deselected.
     While there are no predefined options at all, "not in the list" would be untrue. */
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

/* The clicked button disappears: focus goes back to the search. */
function toSearch(): void {
  if (hasKeys()) panel.value?.querySelector('input')?.focus()
}
function clear(): void {
  toSearch()
  filters.updateFilter(token.key, [])
}

async function retry(): Promise<void> {
  toSearch()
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
      :autofocus="hasKeys()"
      value-key="value"
      :aria-label="token.label"
      :items="items"
      :model-value="picked"
      :ignore-filter="search !== undefined"
      :loading="isLoading"
      :filter="{ placeholder: say.search, icon: icons.search }"
      @leave="onLeave"
    >
      <template #item-label="{ item }">
        <span :data-testid="`mega-filter-value-${token.key}-${item.value}`">{{ item.label }}</span>
      </template>
      <!-- Vue would replace an empty slot with the stock words. -->
      <template #empty>
        <span v-if="refusal === undefined">{{ say.noMatches }}</span>
        <span v-else />
      </template>
      <template #loading>{{ say.loading }}</template>
    </UListbox>
    <p
      v-if="search?.hasMore.value && refusal === undefined && !isLoading"
      class="more"
    >
      {{ say.firstOnly(found().length) }}
    </p>
    <div
      v-if="refusal !== undefined"
      class="failure"
      role="alert"
    >
      <span>{{ isForbidden ? say.listForbidden : say.listFailed }}</span>
      <UButton
        v-if="!isForbidden"
        size="xs"
        color="neutral"
        variant="subtle"
        :label="say.again"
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
        :label="say.clearChoice(selected.length)"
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

/* Names can be identical up to the last words: truncated ones cannot be told apart. */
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
