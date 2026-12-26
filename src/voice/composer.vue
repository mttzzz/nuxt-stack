<script setup lang="ts">
/* THE FIELD OF A LETTER, the new one or «Дописать…»: the words, the files and recordings, and the buttons, all inside one frame. While a
   recording of this letter runs, the row of buttons is the recording's. */

import { useQueryClient } from '@tanstack/vue-query'
import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import { UButton, UTextarea } from '#components'

import { createFailureText } from '../errors/index.ts'
import { MicIcon, PaperclipIcon, SendIcon, TrashIcon } from '../icons.ts'
import { cargoWords } from './amounts.ts'
import { clockWords } from './clock.ts'
import DraftFiles from './draft-files.vue'
import { addFiles, isFileDrag, type Letter, pastedFiles } from './draft.ts'
import { canRecord, discardRecording, finishRecording, isAsking, levels, startRecording } from './recorder.ts'
import { recording } from './recording-state.ts'
import { FILES_MAX, RECORDING_MAX_SECONDS, TEXT_MAX } from './types.ts'

const {
  letter,
  label,
  placeholder,
  person = undefined,
  canAttach,
  compact = false,
  disabled = false,
  autofocus = false,
} = defineProps<{
  letter: Letter
  /** The name of the field for a screen reader. */
  label: string
  placeholder: string
  /** Who writes: a sign-out ends their recording. */
  person?: string | undefined
  /** The portal takes files, and so recordings. */
  canAttach: boolean
  /** «Дописать…»: one line with its buttons beside it. */
  compact?: boolean
  disabled?: boolean
  autofocus?: boolean
}>()
const emit = defineEmits<{ send: [] }>()

const client = useQueryClient()
const { icons } = useAppConfig().ui
const failureText = createFailureText({
  unknownOutcome: 'Связь оборвалась. Попробуйте ещё раз: сообщение не уйдёт дважды',
})
const failure = computed(
  () => letter.error && failureText(letter.error, { fallback: 'Не отправилось, попробуйте ещё раз' }),
)
/* Typing clears the words about the last refusal. */
watch(
  () => letter.text,
  () => {
    letter.error = undefined
  },
)

const isRecordable = canRecord()
const isHere = computed(() => recording.value?.letter === letter)
const isFull = computed(() => letter.files.length >= FILES_MAX)
const hasSomething = computed(() => letter.text.trim() !== '' || letter.files.length > 0)
const isReady = computed(() => !disabled && !letter.isSending && !isHere.value && hasSomething.value)
function send(): void {
  if (isReady.value) emit('send')
}
const voice = (): void => void startRecording(letter, client, person)

/* The newest of the levels, the rest of the line still empty. */
const BARS = 48
const wave = computed(() => {
  const last = levels.value.slice(-BARS)
  return Array.from({ length: BARS }, (_, at) => last[at])
})

/* A finger has no `Ctrl+V`, and a focus it did not ask for raises its keyboard. */
const isTouch = matchMedia('(pointer: coarse)').matches
const field = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('field')
const done = useTemplateRef<{ $el?: HTMLElement }>('done')
const focus = (): void => field.value?.textareaRef?.focus()
/* The button that was pressed is gone with the row it stood in. */
watch(isHere, async (here) => {
  await nextTick()
  if (here) done.value?.$el?.focus()
  else if (!isTouch && !document.activeElement?.matches('input, textarea')) focus()
})

const picker = useTemplateRef<HTMLInputElement>('picker')
function add(files: Iterable<File>): void {
  if (!letter.isSending) addFiles(letter, files)
}
function picked(): void {
  const input = picker.value!
  add(input.files ?? [])
  /* The same file chosen again is a change too. */
  input.value = ''
}
function paste(event: ClipboardEvent): void {
  const files = canAttach ? pastedFiles(event) : []
  if (files.length === 0) return
  event.preventDefault()
  event.stopPropagation()
  add(files)
}
function dragover(event: DragEvent): void {
  if (!canAttach || !isFileDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
}
function drop(event: DragEvent): void {
  if (!canAttach || !isFileDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  add(event.dataTransfer!.files)
}

defineExpose({ focus })
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-1.5"
    data-voice-composer
  >
    <div
      class="rounded-lg border border-default bg-default transition-colors focus-within:border-primary"
      @dragover="dragover"
      @drop="drop"
      @paste="paste"
    >
      <div class="flex items-end">
        <UTextarea
          ref="field"
          v-model="letter.text"
          variant="none"
          :rows="compact ? 1 : 3"
          autoresize
          :maxrows="14"
          :maxlength="TEXT_MAX"
          :readonly="letter.isSending"
          :disabled="disabled"
          :placeholder="placeholder"
          :aria-label="label"
          :autofocus="autofocus"
          class="min-w-0 flex-1"
          :ui="{ base: compact ? 'px-3 py-2' : 'px-3 pt-2.5 pb-1 [@media(max-height:32rem)]:max-h-15' }"
          @keydown.ctrl.enter.prevent="send"
          @keydown.meta.enter.prevent="send"
        />
        <div
          v-if="compact && !isHere"
          class="flex shrink-0 gap-0.5 p-0.5"
        >
          <template v-if="canAttach">
            <UButton
              :icon="PaperclipIcon"
              aria-label="Приложить файлы"
              :disabled="letter.isSending || disabled"
              color="neutral"
              variant="ghost"
              square
              class="text-muted"
              @click="picker?.click()"
            />
            <UButton
              v-if="isRecordable"
              :icon="MicIcon"
              aria-label="Сказать голосом"
              :disabled="letter.isSending || disabled || isFull || recording !== undefined"
              :loading="isAsking"
              color="neutral"
              variant="ghost"
              square
              class="text-muted"
              @click="voice"
            />
          </template>
          <UButton
            v-if="hasSomething"
            :icon="SendIcon"
            aria-label="Отправить дописанное"
            :loading="letter.isSending"
            :disabled="!isReady"
            square
            @click="send"
          />
        </div>
      </div>
      <DraftFiles
        v-if="letter.files.length"
        :letter="letter"
        class="px-3 pt-1 pb-2.5"
      />
      <div
        v-if="isHere"
        class="flex items-center gap-2 border-t border-default p-2"
      >
        <UButton
          :icon="TrashIcon"
          aria-label="Удалить запись"
          color="neutral"
          variant="ghost"
          size="sm"
          square
          @click="discardRecording"
        />
        <span
          class="size-2 shrink-0 rounded-full bg-error motion-safe:animate-pulse"
          aria-hidden="true"
        />
        <span class="shrink-0 text-xs text-default tabular-nums">{{ clockWords(recording!.seconds) }}</span>
        <span
          class="sr-only"
          role="status"
        >
          Идёт запись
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
          ref="done"
          :icon="icons.check"
          label="Готово"
          size="sm"
          class="shrink-0"
          @click="finishRecording"
        />
      </div>
      <div
        v-else-if="!compact"
        class="flex items-center gap-1 border-t border-default p-2"
      >
        <template v-if="canAttach">
          <UButton
            :icon="PaperclipIcon"
            label="Файлы"
            :disabled="letter.isSending || disabled"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="picker?.click()"
          />
          <UButton
            v-if="isRecordable"
            :icon="MicIcon"
            label="Голосом"
            :disabled="letter.isSending || disabled || isFull || recording !== undefined"
            :title="recording ? 'Идёт другая запись' : undefined"
            :loading="isAsking"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="voice"
          />
        </template>
        <UButton
          :icon="SendIcon"
          label="Отправить"
          :loading="letter.isSending"
          :disabled="!isReady"
          size="sm"
          class="ms-auto"
          @click="send"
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
    <p
      v-if="isHere && !compact"
      class="text-xs text-muted"
    >
      До {{ RECORDING_MAX_SECONDS / 60 }} минут. Можно говорить и одновременно листать портал.
    </p>
    <p
      v-else-if="letter.files.length"
      class="text-xs text-muted"
    >
      {{ cargoWords(letter.files)
      }}<span
        v-if="letter.isSending"
        class="tabular-nums"
      >
        · загружаю {{ letter.percent }}%</span
      >
    </p>
    <p
      v-if="letter.notice"
      role="alert"
      class="text-sm text-error"
    >
      {{ letter.notice }}
    </p>
    <p
      v-if="failure"
      role="alert"
      class="text-sm text-error"
    >
      {{ failure }}
    </p>
  </div>
</template>
