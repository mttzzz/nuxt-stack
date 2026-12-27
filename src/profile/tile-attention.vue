<script setup lang="ts">
/* WHAT ASKS FOR ATTENTION: what is wrong in plain words and the one button that cures it. A missing text is typed right here. */

import { computed, shallowRef } from 'vue'

import { UButton, UInput, UTextarea } from '#components'

import { LockIcon, PencilIcon, SendIcon } from './board-icons.ts'
import { useProfileContext } from './context.ts'
import { excessOf } from './excess.ts'
import type { Attention } from './face.ts'
import { usePolling } from './use-telegram.ts'
import { useWrite } from './use-write.ts'

const { attention, section } = defineProps<{ attention: Attention; section: string }>()
const emit = defineEmits<{ connect: [] }>()
const { isVisit, open } = useProfileContext()
const write = useWrite(() => attention.row)

/* The pod's words for what the person must do; a row that cannot be written by them has no button. */
const action = computed(() => {
  const { row } = attention
  if (row.kind === 'telegram') return row.state === 'off' ? 'Подключить' : `Открыть ${row.label}`
  if (row.locked || (!row.save && !row.confirm)) return undefined
  return `Указать ${row.label.toLowerCase()}`
})

const isTyping = shallowRef(false)
const draft = shallowRef('')
const excess = computed(() =>
  attention.row.kind === 'text' ? excessOf(draft.value.trim(), attention.row.max) : undefined,
)

/* A write that ends after the field was given up and opened again must not close the new one. */
let session = 0
function act(): void {
  const { row } = attention
  if (row.kind === 'telegram') emit('connect')
  else if (row.save) {
    session += 1
    draft.value = ''
    write.forget()
    isTyping.value = true
  } else open(section, row.id, true)
}
async function save(): Promise<void> {
  const { row } = attention
  const value = draft.value.trim()
  if (row.kind !== 'text' || !row.save || !value || excess.value !== undefined) return
  const mine = session
  if ((await write.run(() => row.save!(value))) && mine === session) isTyping.value = false
}

/* The person has gone to the bot and pressed «Старт»: what has changed is read when they come back. */
usePolling(
  () => !isVisit.value && attention.row.kind === 'telegram' && attention.row.state === 'blocked',
  async () => {
    if (attention.row.kind === 'telegram') await attention.row.refresh()
  },
)

const failure = computed(() => (isTyping.value ? excess.value : undefined) ?? write.failure.value)
</script>

<template>
  <div class="flex min-w-0 flex-col items-start gap-1.5">
    <p class="flex items-start gap-2.5 text-base font-semibold text-balance wrap-anywhere text-highlighted">
      <span
        class="mt-2 size-2 shrink-0 rounded-full"
        :class="attention.tone === 'warn' ? 'bg-warning' : 'bg-primary'"
      />{{ attention.title }}
    </p>
    <p class="text-sm text-pretty wrap-anywhere text-toned">{{ attention.text }}</p>
    <p
      v-if="attention.row.kind === 'text' && attention.row.locked"
      class="flex items-start gap-1.5 text-xs text-toned"
    >
      <LockIcon class="mt-0.5 size-3 shrink-0" />{{ attention.row.locked }}
    </p>
    <template v-if="!isVisit && action">
      <form
        v-if="isTyping && attention.row.kind === 'text'"
        class="pointer-events-auto mt-2 flex w-full max-w-sm flex-wrap items-center gap-2"
        @submit.prevent="save"
        @keydown.esc.stop.prevent="isTyping = false"
      >
        <UTextarea
          v-if="attention.row.type === 'multiline'"
          v-model="draft"
          autofocus
          autoresize
          :rows="2"
          :aria-label="attention.row.label"
          class="w-full"
        />
        <UInput
          v-else
          v-model="draft"
          autofocus
          :type="attention.row.type === 'tel' ? 'tel' : 'text'"
          :aria-label="attention.row.label"
          :placeholder="attention.row.label"
          class="min-w-32 flex-1"
          :ui="{ base: 'max-sm:min-h-10 pointer-coarse:min-h-10' }"
        />
        <UButton
          type="submit"
          label="Сохранить"
          class="max-sm:min-h-10 pointer-coarse:min-h-10"
          :loading="write.isRunning.value"
          :disabled="!draft.trim() || excess !== undefined"
        />
        <UButton
          label="Отмена"
          color="neutral"
          variant="ghost"
          class="max-sm:min-h-10 pointer-coarse:min-h-10"
          @click="isTyping = false"
        />
      </form>
      <UButton
        v-else-if="attention.row.kind === 'telegram' && attention.row.state === 'blocked'"
        :to="`https://t.me/${attention.row.bot}`"
        target="_blank"
        :icon="SendIcon"
        :label="action"
        class="pointer-events-auto mt-2 max-sm:min-h-10 pointer-coarse:min-h-10"
      />
      <UButton
        v-else
        :icon="attention.row.kind === 'telegram' ? SendIcon : PencilIcon"
        :label="action"
        class="pointer-events-auto mt-2 max-sm:min-h-10 pointer-coarse:min-h-10"
        @click="act"
      />
    </template>
    <p
      v-if="failure"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure }}
    </p>
  </div>
</template>
