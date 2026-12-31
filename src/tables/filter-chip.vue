<script setup lang="ts">
/* CHIP of a selected filter: the button with the name and value opens the editor for its type, next to it is "remove". */

import { useAppConfig } from 'nuxt/app'
import { computed, defineAsyncComponent, onMounted, ref, useTemplateRef, watch } from 'vue'

import { UButton, UFieldGroup, UIcon, UListbox, UPopover, UTooltip } from '#components'

import { say } from '../words/tables/index.ts'
import FilterOptions from './filter-options.vue'
import { onListAutoFocus } from './open-focus.ts'
import type { PresetAs } from './preset-value.ts'
import { useSelectSearch } from './select-search.ts'
import type { FilterToken, Filters } from './use-filters.ts'

/* The calendar and the number input are heavy, and only those who open such a filter need them. */
const FilterPeriod = defineAsyncComponent(() => import('./filter-period.vue'))
const FilterInput = defineAsyncComponent(() => import('./filter-input.vue'))

const {
  token,
  filters,
  presetAs,
  zone,
  autoOpen = false,
} = defineProps<{
  token: FilterToken
  filters: Filters
  presetAs: PresetAs
  zone: string | undefined
  autoOpen?: boolean
}>()
const emit = defineEmits<{ opened: []; remove: [] }>()

const { icons } = useAppConfig().ui
const isOpen = ref(false)
/* The ruble sign, if the project has included `/money/byn.css`; without it the class means nothing. */
const isByn = 'numberLabel' in token.definition && token.definition.numberLabel === 'BYN'

/* The option search is here, not in the editor: that one is unmounted on close, and every opening would start with an empty list. */
const source = token.definition.type === 'select' ? token.definition.asyncOptions : undefined
const search = source && useSelectSearch({ ...source, openRef: isOpen, ownFailure: true })
/* A label that its own query did not provide comes with the search results. */
if (search) {
  watch(search.options, (options) => {
    const chosen = new Set([token.value].flat().map(String))
    for (const { value, label } of options) {
      if (chosen.has(String(value))) filters.updateLabelCache(token.key, value, label)
    }
  })
}

const period = computed(() => {
  const { value } = token
  return typeof value === 'object' && 'start' in value ? value : { start: '', end: '' }
})

function choose(value: Parameters<Filters['updateFilter']>[1]): void {
  filters.updateFilter(token.key, value)
  isOpen.value = false
}

const yesNo = computed(() =>
  [
    { label: say.yes, value: 'true' },
    { label: say.no, value: 'false' },
    { label: say.any, value: '' },
  ].map((item) => ({ ...item, onSelect: () => choose(item.value) })),
)

/* A long value is cut in the chip, and the tooltip has it whole. One that fits needs none: this is known at the opening, once the text has
   its font and width. */
const valueText = useTemplateRef<HTMLElement>('valueText')
const isTold = ref(false)
function tell(isAsked: boolean): void {
  const { scrollWidth = 0, clientWidth = 0 } = valueText.value ?? {}
  isTold.value = isAsked && scrollWidth > clientWidth
}

const element = useTemplateRef<HTMLElement>('element')
onMounted(() => {
  if (!autoOpen) return
  isOpen.value = true
  emit('opened')
  /* A new chip can be past the edge of the row. Two frames: in the first the arrows appear and the row narrows. */
  requestAnimationFrame(() =>
    requestAnimationFrame(() => element.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' })),
  )
})
</script>

<template>
  <div
    ref="element"
    class="mega-filter-token chip"
  >
    <UFieldGroup size="xs">
      <UPopover
        v-model:open="isOpen"
        :content="token.type === 'select' ? { onOpenAutoFocus: onListAutoFocus } : undefined"
      >
        <UTooltip
          :text="token.valueLabel"
          :open="isTold"
          :disabled="isOpen"
          ignore-non-keyboard-focus
          @update:open="tell"
        >
          <UButton
            class="main"
            color="neutral"
            variant="subtle"
            data-chip-main
          >
            <span class="text">
              <span class="name">
                <UIcon
                  v-if="token.icon"
                  :name="token.icon"
                  class="name-icon"
                />
                {{ token.label }}
              </span>
              <span
                ref="valueText"
                class="value"
                :class="{ byn: isByn }"
                >{{ token.valueLabel }}</span
              >
            </span>
          </UButton>
        </UTooltip>

        <template #content>
          <FilterOptions
            v-if="token.type === 'select'"
            :token="token"
            :filters="filters"
            :search="search"
          />
          <FilterPeriod
            v-else-if="token.type === 'date-range'"
            :value="period"
            :preset-as="presetAs"
            :zone="zone"
            @pick="choose"
          />
          <div
            v-else-if="token.type === 'boolean'"
            class="boolean"
          >
            <UListbox
              size="sm"
              value-key="value"
              :aria-label="token.label"
              :items="yesNo"
              :model-value="String(token.value)"
            >
              <template #item-label="{ item }">
                <span :data-testid="`mega-filter-value-${token.key}-${item.value}`">{{ item.label }}</span>
              </template>
            </UListbox>
          </div>
          <FilterInput
            v-else
            :token="token"
            :filters="filters"
            @done="isOpen = false"
          />
        </template>
      </UPopover>

      <UButton
        color="neutral"
        variant="subtle"
        :icon="icons.close"
        :aria-label="say.removeFilter(token.label)"
        @click="emit('remove')"
      />
    </UFieldGroup>
  </div>
</template>

<style scoped>
.chip {
  display: flex;
  flex: none;
}

.chip :deep(.main) {
  padding: 0.25rem 0.625rem;
  text-align: left;
}

/* «Remove» is beside the value: a finger needs the width for both. */
@media (pointer: coarse) {
  .chip :deep(button) {
    min-width: var(--press);
    min-height: var(--press);
    justify-content: center;
  }
}

.text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
  line-height: 1;
}

.name {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--ui-text-dimmed);
  font-size: 0.625rem;
  font-weight: 400;
  white-space: nowrap;
}

.chip :deep(.name-icon) {
  width: 0.75rem;
  height: 0.75rem;
}

.value {
  max-width: 12rem;
  overflow: hidden;
  line-height: 1rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.boolean {
  width: 10rem;
}

.boolean > :deep([data-slot='root']) {
  border-radius: 0;
  box-shadow: none;
  outline: none;
}
</style>
