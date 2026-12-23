<script setup lang="ts">
/* НОВЫЙ ВАРИАНТ СПОРНОГО ПОЛЯ: строка под полем, которое, пока человек его правил, изменил кто-то другой. Кнопка подставляет чужое значение в
   само поле, поэтому видно любое: у списка — название, у даты — дата. Свои стили — обычный CSS: Tailwind проекта классов пакета не читает. */

import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

import { UButton } from '#components'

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
    <div
      v-if="dispute"
      class="dispute"
    >
      <span
        v-if="dispute.isTaken"
        class="words"
        >Подставлен новый вариант</span
      >
      <span
        v-else-if="shown !== undefined"
        class="words"
        >Новый вариант: <b class="value">{{ shown }}</b></span
      >
      <span
        v-else
        class="words"
        >Это поле изменили, пока вы правили</span
      >
      <UButton
        variant="outline"
        color="neutral"
        size="xs"
        :label="dispute.isTaken ? 'Вернуть мой' : shown === undefined ? 'Показать новый' : 'Взять'"
        @click="dispute.isTaken ? form.restore(name) : form.take(name)"
      />
    </div>
  </div>
</template>

<style scoped>
.dispute {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
  margin-top: 0.375rem;
  padding: 0.375rem 0.375rem 0.375rem 0.625rem;
  border-left: 2px solid var(--ui-warning);
  border-radius: var(--ui-radius);
  background: color-mix(in oklab, var(--ui-warning) 10%, transparent);
  color: var(--ui-text-toned);
  font-size: 0.8125rem;
  line-height: 1.5rem;
}

.words {
  /* Уже девяти rem — кнопка уходит под слова. */
  flex: 1 1 9rem;
  min-width: 0;
  white-space: pre-line;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
}

.value {
  color: var(--ui-text-highlighted);
  font-weight: 600;
}
</style>
