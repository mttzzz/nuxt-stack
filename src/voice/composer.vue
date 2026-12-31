<script setup lang="ts">
/* THE FIELD of the chat: one line that grows, the clip left of it, the microphone right, which turns into «Отправить» once there is
   something to send. A recording takes the place of the line, and «Отправить» ends it and sends it. What is quoted and the attached files
   stand above. */

import { useQueryClient } from '@tanstack/vue-query'
import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import { UButton, UTextarea } from '#components'

import { hasKeys } from '../has-keys.ts'
import { cargoWords } from './amounts.ts'
import type { Quote } from './chat.ts'
import { clockWords } from './clock.ts'
import DraftFiles from './draft-files.vue'
import { addFiles, type Letter, removeFile } from './draft.ts'
import { MicIcon, PaperclipIcon, SendIcon, TrashIcon } from './icons.ts'
import { asking, canRecord, discardRecording, finishRecording, levels, startRecording } from './recorder.ts'
import { recording } from './recording-state.ts'
import { RECORDING_MAX_SECONDS, TEXT_MAX } from './types.ts'

const {
  field,
  person = undefined,
  canAttach,
  quote = undefined,
  team,
} = defineProps<{
  field: Letter
  /** Who writes: a sign-out ends their recording. */
  person?: string | undefined
  /** The portal takes files, and so recordings. */
  canAttach: boolean
  quote?: Quote | undefined
  team: string
}>()
const emit = defineEmits<{ send: []; unquote: []; jump: [key: string] }>()
defineSlots<{ above?: () => unknown }>()

const client = useQueryClient()
const { icons } = useAppConfig().ui
/* A finger has no `Ctrl+V`, and a focus it did not ask for raises its keyboard. */
const isTouch = !hasKeys()

const isSpeakable = canRecord()
const isHere = computed(() => recording.value?.letter === field)
const hasSomething = computed(() => field.text.trim() !== '' || field.files.length > 0)
/* Said and not cut: `maxlength` drops the end of a long paste without a word. */
const beyond = computed(() => Math.max(0, field.text.trim().length - TEXT_MAX))

const line = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('line')
const go = useTemplateRef<{ $el?: HTMLElement }>('go')
const focus = (): void => line.value?.textareaRef?.focus()
/* A button that was pressed may be gone with what it did. */
async function keepFocus(): Promise<void> {
  await nextTick()
  if (!isTouch && !document.activeElement?.matches('input, textarea')) focus()
}

function send(): void {
  if (!hasSomething.value || beyond.value > 0 || isHere.value) return
  emit('send')
  void keepFocus()
}
/* The recording goes with the files and the words already in the field. */
async function sendRecording(): Promise<void> {
  if ((await finishRecording()) && beyond.value === 0) emit('send')
}
function enter(event: KeyboardEvent): void {
  /* An input method composing a letter ends it with Enter; Safari says so only by the code. Shift+Enter and, on a finger's screen, Enter
     start a new line. */
  if (event.isComposing || event.keyCode === 229) return
  if (event.shiftKey || (isTouch && !event.ctrlKey && !event.metaKey)) return
  event.preventDefault()
  send()
}
const voice = (): void => void startRecording(field, client, person)
watch(isHere, async (here) => {
  if (!here) return keepFocus()
  await nextTick()
  go.value?.$el?.focus()
})

/* The newest of the levels, the rest of the line still empty. */
const BARS = 48
const wave = computed(() => {
  const last = levels.value.slice(-BARS)
  return Array.from({ length: BARS }, (_, at) => last[at])
})

/* Nuxt UI measures the field by shrinking it to one line first. The feed above would grow for that moment, and at its end the browser
   moves it back by the difference: it would stand that far from the end, and stop following. The row keeps its height until the next frame.
   The change of the words is seen both as the letter is typed and when the tab puts them there. */
const bar = useTemplateRef<HTMLElement>('bar')
function hold(): void {
  const row = bar.value
  if (!row) return
  row.style.minHeight = `${row.offsetHeight}px`
  requestAnimationFrame(() => (row.style.minHeight = ''))
}
watch(() => field.text, hold, { flush: 'sync' })

const picker = useTemplateRef<HTMLInputElement>('picker')
function picked(): void {
  const input = picker.value!
  addFiles(field, input.files ?? [])
  /* The same file chosen again is a change too. */
  input.value = ''
}

defineExpose({ focus })
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-1.5"
    data-voice-composer
  >
    <div
      v-if="quote"
      class="flex items-center gap-2 ps-1"
      data-voice-quoting
    >
      <button
        type="button"
        class="border-primary focus-visible:outline-primary min-w-0 flex-1 rounded-sm border-s-2 ps-2 text-start text-xs/4 focus-visible:outline-2"
        @click="emit('jump', quote.key)"
      >
        <span class="text-primary not-dark:text-primary-700 block font-semibold">
          {{ quote.side === 'team' ? team : 'Вы' }}
        </span>
        <span
          class="text-muted block truncate"
          :title="quote.words"
          >{{ quote.words }}</span
        >
      </button>
      <UButton
        :icon="icons.close"
        aria-label="Не отвечать на это сообщение"
        color="neutral"
        variant="ghost"
        size="sm"
        square
        @click="emit('unquote')"
      />
    </div>
    <slot name="above" />
    <template v-if="field.files.length">
      <DraftFiles
        :files="field.files"
        class="max-h-56 overflow-y-auto px-1 [@media(max-height:32rem)]:max-h-14"
        @remove="removeFile(field, $event)"
      />
      <p class="text-muted px-1 text-xs">{{ cargoWords(field.files) }}</p>
    </template>
    <p
      v-if="field.notice"
      role="alert"
      class="text-error not-dark:text-error-700 px-1 text-sm"
    >
      {{ field.notice }}
    </p>
    <p
      v-if="beyond > 0"
      role="alert"
      class="text-error not-dark:text-error-700 px-1 text-sm"
    >
      Слишком длинно: до {{ TEXT_MAX }} знаков, лишних {{ beyond }}
    </p>
    <div
      v-if="isHere"
      class="flex items-center gap-2"
    >
      <UButton
        :icon="TrashIcon"
        aria-label="Удалить запись"
        color="neutral"
        variant="ghost"
        square
        class="shrink-0 rounded-full"
        @click="discardRecording"
      />
      <span
        class="bg-error size-2 shrink-0 rounded-full motion-safe:animate-pulse"
        aria-hidden="true"
      />
      <span class="text-default shrink-0 text-xs tabular-nums">{{ clockWords(recording!.seconds) }}</span>
      <span
        class="sr-only"
        role="status"
      >
        Идёт запись, до {{ RECORDING_MAX_SECONDS / 60 }} минут
      </span>
      <div
        class="flex h-7 min-w-0 flex-1 items-center gap-0.5 overflow-hidden"
        aria-hidden="true"
        data-voice-wave
      >
        <span
          v-for="(level, at) in wave"
          :key="at"
          class="min-w-0.5 flex-1 rounded-full"
          :class="level === undefined ? 'h-0.5 bg-(--ui-border-accented)' : 'bg-primary'"
          :style="level === undefined ? undefined : { height: `${Math.max(8, level)}%` }"
        />
      </div>
      <UButton
        ref="go"
        :icon="SendIcon"
        aria-label="Отправить"
        square
        class="shrink-0 rounded-full"
        @mousedown.prevent
        @click="sendRecording"
      />
    </div>
    <div
      v-else
      ref="bar"
      class="flex items-end gap-1"
      @input.capture="hold"
    >
      <UButton
        v-if="canAttach"
        :icon="PaperclipIcon"
        aria-label="Приложить файлы"
        color="neutral"
        variant="ghost"
        square
        class="text-muted shrink-0 rounded-full"
        @click="picker?.click()"
      />
      <UTextarea
        ref="line"
        v-model="field.text"
        variant="none"
        :rows="1"
        autoresize
        :maxrows="6"
        placeholder="Сообщение"
        aria-label="Сообщение"
        class="min-w-0 flex-1"
        :ui="{ base: 'px-2 py-1.5 [@media(max-height:32rem)]:max-h-12' }"
        @keydown.enter="enter"
      />
      <!-- A press keeps the focus, and so the keyboard of a phone, in the field. -->
      <UButton
        v-if="hasSomething || !(canAttach && isSpeakable)"
        ref="go"
        :icon="SendIcon"
        aria-label="Отправить"
        :disabled="!hasSomething || beyond > 0"
        square
        class="shrink-0 rounded-full"
        @mousedown.prevent
        @click="send"
      />
      <UButton
        v-else
        :icon="MicIcon"
        aria-label="Голосом"
        :disabled="recording !== undefined || asking !== undefined"
        :loading="asking === field"
        color="neutral"
        variant="ghost"
        square
        class="text-muted shrink-0 rounded-full"
        @click="voice"
      />
    </div>
    <input
      v-if="canAttach"
      ref="picker"
      type="file"
      multiple
      class="hidden"
      @change="picked"
    />
  </div>
</template>
