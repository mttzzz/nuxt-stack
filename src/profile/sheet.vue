<script setup lang="ts">
/* THE FRAME OF AN OPENED SECTION: on a computer it grows out of the tile over its neighbours, its heading in the very place of the tile's,
   and goes back into it; on a phone it is a drawer. Escape, the cross, a press beside it and Back close it, and the focus returns to the
   tile. What stands inside is `rows.vue`. It comes from the network with the first section opened. */

import { computed, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'

import { UButton, UDrawer, UIcon, UModal } from '#components'

import AccountSwitch from './account-switch.vue'
import { CloseIcon } from './board-icons.ts'
import { useProfileContext } from './context.ts'
import Rows from './rows.vue'
import type { ProfileAccount, ProfileSection } from './types.ts'

const {
  section = undefined,
  accounts = undefined,
  from,
  back,
} = defineProps<{
  /** The open one. */
  section?: ProfileSection | undefined
  accounts?: readonly ProfileAccount[] | undefined
  /** Where the tile of a section stands now. */
  from: (section: string) => DOMRect | undefined
  /** What takes the focus when the sheet has gone. */
  back: (section: string) => HTMLElement | undefined
}>()
const account = defineModel<string>('account')
/** The section whose tile the sheet stands on. */
const emit = defineEmits<{ cover: [section: string | undefined] }>()
defineSlots<Record<`row-${string}`, (props: { isTile: boolean }) => unknown>>()
const { close } = useProfileContext()

const isOpen = computed({
  get: () => section !== undefined,
  set: (open) => {
    if (!open) close()
  },
})
/* The last one stays drawn while the sheet goes back. */
const shown = shallowRef(section)
/* Decided at each opening: a phone turned while it is open keeps what was typed. */
const isPhone = shallowRef(false)
let origin: DOMRect | undefined
watch(
  () => section,
  (now) => {
    if (now) shown.value = now
  },
)
watch(
  () => section?.id,
  (id) => {
    if (id === undefined) {
      emit('cover', undefined)
      return
    }
    shown.value = section
    isPhone.value = matchMedia('(max-width: 639px)').matches
    origin = from(id)
    void section?.onOpen?.()
  },
  { immediate: true },
)

const choices = computed(() => (shown.value?.ofAccount && accounts && accounts.length > 1 ? accounts : undefined))
const current = computed(() => accounts?.find(({ id }) => id === account.value))

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(value, most))
const EDGE = 16
const body = useTemplateRef<HTMLElement>('body')
let watcher: ResizeObserver | undefined
let sheet: HTMLElement | undefined

/* The screen of the sheet is what the keyboard leaves of it (`defaults/runtime/mobile.client.ts`); without the package's mobile
   defaults, the whole window. */
const VIEW_TOP = 'var(--view-top, 0px)'
const VIEW_HEIGHT = 'var(--view-h, 100dvh)'
/* Where the heading of the tile was. */
let wanted = EDGE
/* There while it fits, else moved just enough. */
function stand(): void {
  if (!sheet) return
  sheet.style.top = `clamp(calc(${VIEW_TOP} + ${EDGE}px), ${wanted}px, calc(${VIEW_TOP} + ${VIEW_HEIGHT} - ${EDGE + sheet.offsetHeight}px))`
}
/* The sheet takes the tile's left top corner and is at least as wide; where the screen ends it moves just enough to fit. */
function place(): void {
  if (!sheet) return
  const start = origin ?? new DOMRect(innerWidth / 2 - 260, innerHeight / 5, 520, 160)
  const width = Math.min(innerWidth - EDGE * 2, Math.max(start.width, 480), 760)
  const left = clamp(start.left, EDGE, innerWidth - EDGE - width)
  Object.assign(sheet.style, {
    width: `${width}px`,
    left: `${left}px`,
    maxHeight: `calc(${VIEW_HEIGHT} - ${EDGE * 2}px)`,
  })
  wanted = start.top
  stand()
  const top = sheet.offsetTop
  sheet.style.setProperty(
    '--nuxt-stack-from',
    `translate(${start.left - left}px, ${start.top - top}px) scale(${start.width / width}, ${Math.min(1, start.height / sheet.offsetHeight)})`,
  )
}
/* A form that opens inside makes the sheet taller: it moves up rather than off the screen. */
function settle(): void {
  if (!sheet) return
  sheet.style.transition = 'top 150ms'
  stand()
}
function release(): void {
  watcher?.disconnect()
  removeEventListener('resize', place)
  sheet = undefined
}
watch(
  [body, () => shown.value?.id],
  ([element, id]) => {
    release()
    const found = element?.closest<HTMLElement>('[role="dialog"]')
    if (!found || isPhone.value || id === undefined) return
    sheet = found
    place()
    watcher = new ResizeObserver(settle)
    watcher.observe(sheet)
    addEventListener('resize', place)
    emit('cover', id)
  },
  { flush: 'post' },
)
onBeforeUnmount(release)

const content = {
  /* A field a tile asked for keeps its cursor; otherwise the sheet itself takes the focus, not its cross: the first Tab goes to the
     first setting. */
  onOpenAutoFocus(event: Event): void {
    event.preventDefault()
    const box = event.target as HTMLElement
    if (!box.contains(document.activeElement)) box.focus()
  },
  onCloseAutoFocus(event: Event): void {
    event.preventDefault()
    if (shown.value) back(shown.value.id)?.focus({ preventScroll: true })
  },
}
const MODAL = {
  transition: false,
  ui: {
    overlay:
      'bg-elevated/70 data-[state=open]:animate-[nuxt-stack-appear_200ms_ease-out] data-[state=closed]:animate-[nuxt-stack-vanish_180ms_ease-in] motion-reduce:animate-none! dark:bg-default/75',
    content:
      'nuxt-stack-sheet top-4 left-4 w-auto max-w-none translate-x-0 translate-y-0 divide-y-0 overflow-hidden rounded-2xl shadow-2xl ring ring-default dark:bg-elevated dark:ring-accented',
  },
}
</script>

<template>
  <component
    :is="isPhone ? UDrawer : UModal"
    v-model:open="isOpen"
    :title="shown?.title"
    :description="shown?.hint ?? shown?.title"
    :content="content"
    v-bind="isPhone ? {} : MODAL"
  >
    <template #content>
      <div
        v-if="shown"
        ref="body"
        class="flex min-h-0 flex-1 flex-col"
      >
        <header class="flex shrink-0 items-start gap-2 px-5 pt-4 pb-3">
          <UIcon
            :name="shown.icon"
            class="mt-0.5 size-4 shrink-0 text-toned"
          />
          <!-- The window already has this name and description for a screen reader. -->
          <div
            class="min-w-0 flex-1"
            aria-hidden="true"
          >
            <p class="text-sm font-semibold wrap-anywhere text-highlighted">{{ shown.title }}</p>
            <p
              v-if="shown.hint"
              class="mt-1 text-sm text-pretty wrap-anywhere text-muted"
            >
              {{ shown.hint }}
            </p>
          </div>
          <UButton
            :icon="CloseIcon"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Закрыть"
            class="-me-2 -mt-1.5 justify-center max-sm:size-10 pointer-coarse:size-10"
            @click="close"
          />
        </header>
        <!-- The outline of the account box is drawn outside it: the line of room above is for it. -->
        <div class="min-h-0 flex-1 overflow-y-auto px-5 pt-px pb-2">
          <div
            v-if="choices && account"
            class="mb-1 flex flex-col items-start gap-2 rounded-xl bg-primary/5 p-3 ring ring-primary/25"
          >
            <AccountSwitch
              v-model="account"
              :accounts="choices"
            />
            <p class="text-xs text-pretty wrap-anywhere text-toned">
              Это настройки аккаунта, а не ваши личные: у каждого аккаунта они свои.
              <template v-if="current?.hint">Сейчас: {{ current.hint }}</template>
            </p>
          </div>
          <!-- A field half typed for one account must not stay for another. -->
          <Rows
            :key="`${account}:${shown.id}`"
            :section="shown"
          >
            <template
              v-for="(_, name) in $slots"
              #[name]="slot"
            >
              <slot
                :name="name"
                v-bind="slot"
              />
            </template>
          </Rows>
        </div>
      </div>
    </template>
  </component>
</template>

<style>
@keyframes nuxt-stack-grow {
  from {
    transform: var(--nuxt-stack-from, scale(0.96));
    opacity: 0.5;
  }
}
@keyframes nuxt-stack-shrink {
  to {
    transform: var(--nuxt-stack-from, scale(0.96));
    opacity: 0;
  }
}
@keyframes nuxt-stack-appear {
  from {
    opacity: 0;
  }
}
@keyframes nuxt-stack-vanish {
  to {
    opacity: 0;
  }
}
.nuxt-stack-sheet {
  transform-origin: 0 0;
}
.nuxt-stack-sheet[data-state='open'] {
  animation: nuxt-stack-grow 280ms cubic-bezier(0.2, 0.9, 0.25, 1);
}
.nuxt-stack-sheet[data-state='closed'] {
  animation: nuxt-stack-shrink 180ms ease-in forwards;
}
.nuxt-stack-sheet[data-state='open'] > * {
  animation: nuxt-stack-appear 220ms 70ms both;
}
@media (prefers-reduced-motion: reduce) {
  .nuxt-stack-sheet,
  .nuxt-stack-sheet > * {
    animation: none !important;
    transition: none !important;
  }
}
</style>
