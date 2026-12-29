<script setup lang="ts">
/* EDITOR FOR A NUMBER, RANGE AND TEXT. A number is applied by button or Enter; text also by itself, after a pause in typing. */

import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { UButton, UInput, UInputNumber } from '#components'

import { HAS_LANGUAGES } from '../words/index.ts'
import { say } from '../words/tables/index.ts'
import type { FilterToken, Filters } from './use-filters.ts'

const { token, filters } = defineProps<{ token: FilterToken; filters: Filters }>()
const emit = defineEmits<{ done: [] }>()

/* Nuxt UI knows one Spanish, of Spain: with a decimal comma. */
const locale = () => (HAS_LANGUAGES ? say.language : undefined)
const PAUSE_MS = 300

/* A cleared field yields `undefined` or `null`. */
const toNumber = (text: string): number | undefined => (text === '' ? undefined : Number(text))
const toText = (number: number | null | undefined): string => (Number.isFinite(number) ? String(number) : '')

const initial = token.value
const bounds = typeof initial === 'object' && 'min' in initial ? initial : undefined
const min = ref(toNumber(bounds?.min ?? ''))
const max = ref(toNumber(bounds?.max ?? ''))
const single = ref(typeof initial === 'string' && token.type === 'number' ? toNumber(initial) : undefined)
const text = ref(typeof initial === 'string' ? initial : '')

const unit = computed(() => {
  const { definition } = token
  return definition.type === 'number-range' || definition.type === 'number' ? definition.numberLabel : undefined
})
const isFilled = computed(() => {
  if (token.type === 'text') return text.value !== ''
  if (token.type === 'number') return toText(single.value) !== ''
  return toText(min.value) !== '' || toText(max.value) !== ''
})

let pause: ReturnType<typeof setTimeout> | undefined
function writeText(): void {
  clearTimeout(pause)
  pause = undefined
  filters.updateFilter(token.key, text.value)
}
watch(text, () => {
  clearTimeout(pause)
  pause = setTimeout(writeText, PAUSE_MS)
})
/* The popup was closed before the pause ended: the typed input is not lost. A write would bring back a removed filter. */
onBeforeUnmount(() => {
  if (pause !== undefined && token.key in filters.activeFilters) writeText()
  else clearTimeout(pause)
})

function write(): void {
  if (token.type === 'text') writeText()
  else if (token.type === 'number') filters.updateFilter(token.key, toText(single.value))
  else filters.updateFilter(token.key, { min: toText(min.value), max: toText(max.value) })
}

/* Erased fields clear the value, but the popup stays: there is nothing to close it for yet. */
function apply(): void {
  write()
  if (isFilled.value) emit('done')
}

/* We listen on the wrapper: by this point the field has already accepted the typed input. */
function onEnter(event: KeyboardEvent): void {
  if (event.target instanceof HTMLInputElement && !event.isComposing) apply()
}

const panel = useTemplateRef<HTMLElement>('panel')
function clear(): void {
  panel.value?.querySelector('input')?.focus()
  min.value = undefined
  max.value = undefined
  single.value = undefined
  text.value = ''
  write()
}
</script>

<template>
  <div
    ref="panel"
    class="form"
    :class="{ narrow: token.type === 'number' }"
    @keydown.enter="onEnter"
  >
    <template v-if="token.type === 'number-range'">
      <p class="title">
        {{ say.range }} <span :class="{ byn: unit === 'BYN' }">{{ unit }}</span>
      </p>
      <div class="pair">
        <UInputNumber
          v-model="min"
          :locale="locale()"
          :step-snapping="false"
          size="sm"
          autofocus
          :placeholder="say.from"
          :aria-label="say.from"
          :increment="false"
          :decrement="false"
        />
        <span aria-hidden="true">—</span>
        <UInputNumber
          v-model="max"
          :locale="locale()"
          :step-snapping="false"
          size="sm"
          :placeholder="say.to"
          :aria-label="say.to"
          :increment="false"
          :decrement="false"
        />
      </div>
    </template>
    <UInputNumber
      v-else-if="token.type === 'number'"
      v-model="single"
      :locale="locale()"
      :step-snapping="false"
      size="sm"
      autofocus
      :placeholder="token.label"
      :aria-label="token.label"
    />
    <UInput
      v-else
      v-model="text"
      size="sm"
      autofocus
      :placeholder="token.label"
      :aria-label="token.label"
    />
    <div class="actions">
      <UButton
        v-if="isFilled"
        size="xs"
        color="neutral"
        variant="ghost"
        :label="say.clear"
        @click="clear"
      />
      <span v-else />
      <!-- Never disabled: `UInputNumber` emits the value on leaving the field,
           and a disabled button could not be clicked right after typing. -->
      <UButton
        size="xs"
        :label="say.apply"
        @click="apply"
      />
    </div>
  </div>
</template>

<style scoped>
.form {
  display: grid;
  gap: 0.75rem;
  width: 16rem;
  max-width: calc(100vw - 1rem);
  padding: 0.75rem;
}

.narrow {
  width: 14rem;
}

.title {
  margin: 0;
  color: var(--ui-text-dimmed);
  font-size: 0.75rem;
  font-weight: 500;
}

.pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 0.5rem;
  color: var(--ui-text-dimmed);
  font-size: 0.75rem;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
</style>
