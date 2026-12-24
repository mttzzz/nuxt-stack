<script setup lang="ts">
/* НОВЫЙ ВАРИАНТ СПОРНОГО ПОЛЯ: строка под полем, которое, пока человек его правил, изменил кто-то другой. Кнопка подставляет чужое значение в
   само поле, поэтому видно любое: у списка — название, у даты — дата. Свои стили — обычный CSS: Tailwind проекта классов пакета не читает. */

import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

import { UAlert } from '#components'

import type { EditForm } from './index.ts'

/* Что значит каждый проп — в dispute.d.vue.ts; там же и настоящие типы: здесь поле — любое. */
const { form, name, text } = defineProps<{
  form: Pick<EditForm<object, Record<string, unknown>>, 'state' | 'disputes' | 'take' | 'restore' | 'showsDispute'>
  name: string
  text?: true | ((value: any) => string | undefined) | undefined
}>()

const dispute = computed(() => form.disputes.value[name])
const shown = computed(() => {
  if (dispute.value === undefined || !text) return undefined
  const value: unknown = dispute.value.theirs
  const words = text === true ? String(value ?? '') : text(value)
  return words === '' ? 'пусто' : words
})

const words = computed(() => {
  if (dispute.value?.isTaken) return 'Подставлен новый вариант'
  return shown.value === undefined ? 'Это поле изменили, пока вы правили' : `Новый вариант: ${shown.value}`
})
const actions = computed(() => {
  const isTaken = dispute.value?.isTaken
  return [
    {
      label: isTaken ? 'Вернуть мой' : shown.value === undefined ? 'Показать новый' : 'Взять',
      color: 'neutral' as const,
      variant: 'outline' as const,
      onClick: () => (isTaken ? form.restore(name) : form.take(name)),
    },
  ]
})

const line = useTemplateRef<HTMLElement>('line')
let hide: () => void
onMounted(() => {
  /* Отказ приходит вместе со спором: строки в этот момент ещё нет. */
  hide = form.showsDispute(name, () => {
    void nextTick(() => line.value?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  })
})
onBeforeUnmount(() => hide())
</script>

<template>
  <div
    ref="line"
    role="status"
  >
    <UAlert
      v-if="dispute"
      class="dispute"
      color="warning"
      variant="soft"
      orientation="horizontal"
      :title="words"
      :actions="actions"
    />
  </div>
</template>

<style scoped>
.dispute {
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
  margin-top: 0.375rem;
  padding: 0.5rem;
}

.dispute :deep([data-slot='wrapper']) {
  /* Уже девяти rem — кнопка уходит под слова. */
  flex: 1 1 9rem;
}

.dispute :deep([data-slot='title']) {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
  color: var(--ui-text-toned);
  font-weight: 400;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
