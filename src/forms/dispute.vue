<script setup lang="ts">
/* NEW VERSION OF A DISPUTED FIELD: a line under a field that someone else changed while the user was editing it. The button puts the other
   person's value into the field itself, so any value can be seen: a list shows the name, a date field shows the date. */

import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

import { UAlert } from '#components'

import type { EditForm } from './index.ts'

/* What each prop means is in dispute.d.vue.ts; the real types are there too: here it can be any field. */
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
  /* The rejection arrives together with the dispute: the line does not exist yet at this moment. */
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
  /* When the width is less than nine rem, the button wraps below the text. */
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
