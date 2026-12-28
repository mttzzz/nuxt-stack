<script setup lang="ts">
/* A VALUE CHANGED WHERE IT STANDS: the value, the pencil, the field in its place. Enter keeps it, Escape gives up, and the focus goes back
   to the pencil. The address one signs in with changes by a code in a window of its own, a choice by its list. `isBare`: without the
   label and the hint, which the head of the profile draws itself. */

import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue'

import { UDropdownMenu, UFormField, UIcon, UInput, UTextarea } from '#components'

import ProfileButton from './button.vue'
import { useProfileContext } from './context.ts'
import { excessOf } from './excess.ts'
import { LockIcon, SelectorIcon } from './rows/icons.ts'
import type { ChoiceRow, TextRow } from './types.ts'
import { useLatestWrite } from './use-latest-write.ts'
import { useWindow } from './use-window.ts'
import { useWrite } from './use-write.ts'

const { row, isBare = false } = defineProps<{ row: TextRow | ChoiceRow; isBare?: boolean | undefined }>()

const context = useProfileContext()
const { icons } = useAppConfig().ui

const {
  shown: chosen,
  set: choose,
  failure: choiceFailure,
} = useLatestWrite(
  () => row,
  () => row.value,
  async (value) => {
    if (row.kind === 'choice') await row.save?.(value)
  },
)
const words = computed(() => {
  if (row.kind === 'choice') return row.options.find(({ value }) => value === chosen.value)?.label ?? 'Не выбрано'
  return row.value === '' ? (row.empty ?? 'Не указано') : row.value
})
const isEmpty = computed(() => (row.kind === 'text' ? row.value === '' : chosen.value === ''))
const isNeeded = computed(() => row.kind === 'text' && row.value === '' && row.needed !== undefined)
const canChange = computed(
  () =>
    !context.isVisit.value &&
    row.locked === undefined &&
    (row.save !== undefined || (row.kind === 'text' && row.confirm !== undefined)),
)
const isLit = computed(() => context.saved.value === row.id)
const verb = computed(() => (isEmpty.value ? 'Указать' : 'Изменить'))

const options = computed(() =>
  row.kind === 'choice'
    ? row.options.map(({ value, label, hint }) => ({
        label,
        description: hint,
        type: 'checkbox' as const,
        checked: value === chosen.value,
        onUpdateChecked: () => void choose(value),
      }))
    : [],
)

/* The field of a text. */
const { isRunning, failure, run, forget } = useWrite(() => row)
const isTyping = shallowRef(false)
const draft = shallowRef('')
/* A write that ends after the field was given up and opened again must not close the new one. */
let session = 0
const typed = computed(() => draft.value.trim())
const excess = computed(() => (row.kind === 'text' ? excessOf(typed.value, row.max) : undefined))
const canSave = computed(
  () => row.kind === 'text' && excess.value === undefined && (typed.value !== '' || row.clearable === true),
)

const email = useWindow(() => import('./email-window.vue'))
const { component: EmailWindow, isOpen: isEmailOpen, failure: emailFailure } = email
const form = useTemplateRef<HTMLFormElement>('form')
const pencil = useTemplateRef<{ $el: HTMLElement }>('pencil')

function start(): void {
  if (row.kind !== 'text' || !canChange.value) return
  if (row.confirm) {
    void email.open()
    return
  }
  session += 1
  forget()
  draft.value = row.value
  isTyping.value = true
}
async function close(): Promise<void> {
  /* A field the person has left for another place keeps its focus there. Safari does not focus a button that is pressed: after
     «Отмена» the focus is on what holds the field, the board or the page. */
  const active = document.activeElement
  const isInside = form.value?.contains(active) === true
  const isAround = form.value !== null && active?.contains(form.value) === true
  isTyping.value = false
  await nextTick()
  if (isInside || isAround) pencil.value?.$el.focus({ preventScroll: isAround })
}
async function save(): Promise<void> {
  if (!canSave.value) return
  const next = typed.value
  if (next === row.value) {
    await close()
    return
  }
  const mine = session
  const isSaved = await run(async () => {
    if (row.kind === 'text') await row.save?.(next)
  })
  if (isSaved && mine === session) await close()
}

const isCopied = shallowRef<boolean>()
let fading: ReturnType<typeof setTimeout> | undefined
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(row.value)
    isCopied.value = true
  } catch {
    isCopied.value = false
  }
  clearTimeout(fading)
  fading = setTimeout(() => (isCopied.value = undefined), 2000)
}
onBeforeUnmount(() => clearTimeout(fading))

/* Only at the mount: the field of the opened section, not of a tile that already stands under it. */
onMounted(() => {
  if (context.isEditing.value && context.row.value === row.id) start()
})

/* The address named this row: what the portal needs and does not have is typed at once. */
defineExpose({
  ask(id: string): void {
    if (id === row.id && isNeeded.value) start()
  },
})

/* The room below is for «Сохранить»: what brings the field above a phone's keyboard brings its buttons too. */
const FIELD =
  'max-sm:min-h-10 max-sm:scroll-mb-28 max-sm:text-base pointer-coarse:min-h-10 pointer-coarse:scroll-mb-28 pointer-coarse:text-base'
const MENU = {
  content: 'max-w-[min(24rem,var(--reka-dropdown-menu-content-available-width))]',
  item: 'max-sm:min-h-10 pointer-coarse:min-h-10',
}
/* In the head the value of a choice is itself the button of its list. */
const wrapper = computed(() => (row.kind === 'choice' ? UDropdownMenu : 'div'))
const wrapping = computed(() =>
  row.kind === 'choice' ? { items: options.value, content: { align: 'start' as const }, ui: MENU } : {},
)
</script>

<template>
  <div class="relative min-w-0">
    <form
      v-if="isTyping && row.kind === 'text'"
      ref="form"
      class="flex flex-col gap-2"
      novalidate
      @submit.prevent="save"
      @keydown.esc.stop.prevent="close"
    >
      <UFormField
        :label="isBare ? undefined : row.label"
        :help="isNeeded ? row.needed : isBare ? undefined : row.hint"
        :error="excess ?? failure"
      >
        <UTextarea
          v-if="row.type === 'multiline'"
          v-model="draft"
          autofocus
          autoresize
          :rows="3"
          size="lg"
          class="w-full"
          :aria-label="isBare ? row.label : undefined"
          :ui="{ base: FIELD }"
          @keydown.ctrl.enter="save"
          @keydown.meta.enter="save"
        />
        <UInput
          v-else
          v-model="draft"
          autofocus
          size="lg"
          class="w-full"
          :type="row.type === 'tel' ? 'tel' : 'text'"
          :autocomplete="row.type === 'tel' ? 'tel' : 'off'"
          :placeholder="row.empty"
          :aria-label="isBare ? row.label : undefined"
          :ui="{ base: FIELD }"
        />
      </UFormField>
      <div class="flex flex-wrap items-center gap-2">
        <ProfileButton
          type="submit"
          label="Сохранить"
          :disabled="!canSave"
          :is-busy="isRunning"
        />
        <ProfileButton
          label="Отмена"
          color="neutral"
          variant="ghost"
          @click="close"
        />
      </div>
    </form>

    <div
      v-else
      class="flex items-start"
      :class="isBare ? 'gap-1' : 'gap-3'"
    >
      <div
        class="min-w-0"
        :class="isBare ? 'flex flex-col items-start' : 'flex-1'"
      >
        <p
          v-if="!isBare"
          class="text-xs text-muted"
        >
          {{ row.label }}
        </p>

        <template v-if="isBare && canChange">
          <component
            :is="wrapper"
            v-bind="wrapping"
          >
            <ProfileButton
              ref="pencil"
              color="neutral"
              variant="ghost"
              class="group/value -ms-1.5 min-h-7 max-w-[calc(100%+0.375rem)] justify-start px-1.5 py-1 text-start text-sm/5 text-highlighted transition-colors duration-700 motion-reduce:transition-none"
              :class="isLit && 'bg-primary/15'"
              @click="start"
            >
              <!-- The name holds the words a person sees: speech input presses a button by them. -->
              <span class="min-w-0 wrap-anywhere">
                <span
                  class="whitespace-pre-line"
                  :class="isEmpty && 'font-normal text-toned'"
                  >{{ words }}</span
                >
                <UIcon
                  :name="isLit ? icons.check : row.kind === 'choice' ? SelectorIcon : icons.edit"
                  class="ms-1.5 inline-block size-3.5 align-[-0.15em]"
                  :class="isLit ? 'text-success' : 'text-muted group-hover/value:text-toned'"
                />
                <span class="sr-only">. {{ verb }}: {{ row.label }}</span>
              </span>
            </ProfileButton>
          </component>
        </template>
        <!-- The room around the light is taken outside the text: under a `max-width` it would take width from the words. -->
        <p
          v-else
          class="mt-0.5 rounded-md text-sm font-medium wrap-anywhere transition-colors duration-700 motion-reduce:transition-none"
          :class="[
            isBare ? 'max-w-full' : '-mx-1 px-1',
            isEmpty ? 'font-normal text-toned' : 'text-highlighted',
            isLit && 'bg-primary/15',
          ]"
        >
          <span class="whitespace-pre-line">{{ words }}</span>
          <UIcon
            v-if="isLit"
            :name="icons.check"
            class="ms-1.5 inline-block size-4 align-[-0.15em] text-success"
          />
        </p>

        <p
          v-if="isNeeded"
          class="mt-1 flex items-start gap-2 text-highlighted"
          :class="isBare ? 'text-xs' : 'text-sm'"
        >
          <span
            class="size-2 shrink-0 rounded-full bg-warning"
            :class="isBare ? 'mt-1' : 'mt-1.5'"
          />{{ row.needed }}
        </p>
        <p
          v-if="row.locked !== undefined"
          class="mt-1 flex items-start gap-1.5 text-xs text-pretty text-muted"
        >
          <UIcon
            :name="LockIcon"
            class="mt-0.5 size-3 shrink-0"
          />{{ row.locked }}
        </p>
        <p
          v-else-if="!isBare && row.hint"
          class="mt-1 text-xs text-pretty text-muted"
        >
          {{ row.hint }}
        </p>
        <p
          v-if="failure ?? choiceFailure ?? emailFailure"
          role="alert"
          class="mt-1.5 text-sm text-error"
        >
          {{ failure ?? choiceFailure ?? emailFailure }}
        </p>
        <p
          v-if="isCopied === false"
          role="alert"
          class="mt-1.5 text-sm text-error"
        >
          Не получилось скопировать
        </p>
      </div>

      <ProfileButton
        v-if="row.kind === 'text' && row.copy && row.value !== '' && !context.isVisit.value"
        size="sm"
        color="neutral"
        variant="ghost"
        :icon="isCopied ? icons.copyCheck : icons.copy"
        :aria-label="`Скопировать: ${row.label}`"
        @click="copy"
      />
      <template v-if="!isBare && canChange">
        <ProfileButton
          v-if="row.kind === 'text'"
          ref="pencil"
          size="sm"
          :color="isNeeded ? 'primary' : 'neutral'"
          :variant="isNeeded ? 'solid' : 'outline'"
          :label="verb"
          :aria-label="`${verb}: ${row.label}`"
          @click="start"
        />
        <UDropdownMenu
          v-else
          :items="options"
          :content="{ align: 'end' }"
          :ui="MENU"
        >
          <ProfileButton
            size="sm"
            color="neutral"
            variant="outline"
            :label="verb"
            :aria-label="`${verb}: ${row.label}`"
          />
        </UDropdownMenu>
      </template>
    </div>

    <span
      class="sr-only"
      role="status"
      >{{ isLit ? 'Сохранено' : '' }}</span
    >
    <p
      v-if="isCopied"
      class="sr-only"
      role="status"
    >
      Скопировано
    </p>
    <component
      :is="EmailWindow"
      v-if="EmailWindow && row.kind === 'text'"
      v-model:open="isEmailOpen"
      :row="row"
    />
  </div>
</template>
