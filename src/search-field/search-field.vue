<script setup lang="ts">
/* THE SEARCH FIELD: `UInput` with a cross that takes room only while it is seen, no narrower than its own hint. */

import { useAppConfig } from 'nuxt/app'
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'

import { UButton, UInput } from '#components'

import { hasKeys } from '../has-keys.ts'
import { say } from '../words/search/index.ts'

/* What each prop means is in search-field.d.vue.ts. */
const {
  placeholder,
  icon,
  slash = true,
  ui,
} = defineProps<{
  placeholder?: string
  icon?: any
  loading?: boolean
  autofocus?: boolean
  disabled?: boolean
  slash?: boolean
  ui?: Record<string, any>
}>()
const [model, { lazy }] = defineModel<string, 'lazy'>({ default: '' })

const { icons } = useAppConfig().ui
const field = useTemplateRef<{ inputRef: HTMLInputElement | null }>('field')
const input = computed(() => field.value?.inputRef ?? null)
defineExpose({ inputRef: input })

const hint = computed(() => placeholder ?? say.hint)

/* What is typed stands here until it is sent: Vue writes the value of a field at every rendering, and an answer of the server or its spinner would
   put the former search back over it. */
const typed = shallowRef(model.value)
watch(model, (text) => (typed.value = text))
function type(text: unknown): void {
  typed.value = String(text ?? '')
  if (!lazy) model.value = typed.value
}

function clear(): void {
  typed.value = model.value = ''
  /* The cross goes away under the focus. */
  if (hasKeys()) input.value?.focus()
}
/* The first press clears, the next one is for the window around the field. */
function onEscape(event: KeyboardEvent): void {
  if (typed.value === '' || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  clear()
}

const isTypedInto = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches('input,textarea,select'))
/* By the place of the key: a Russian keyboard has a dot there. */
function onKey(event: KeyboardEvent): void {
  const isSlash = event.key === '/' || (event.code === 'Slash' && !event.shiftKey)
  if (!slash || !isSlash || event.ctrlKey || event.metaKey || event.altKey) return
  const own = input.value
  /* Not drawn, or under an open window. */
  if (!own?.getClientRects().length || own.disabled || own.closest('[inert],[aria-hidden="true"]')) return
  /* Another field of the page has taken it. */
  if (event.defaultPrevented || isTypedInto(event.target)) return
  event.preventDefault()
  own.focus()
  own.select()
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))

/* The least width of an element in a row is that of what is in it, and never more than `max-width`: so a hidden copy of the hint holds the field, and
   a place narrower than the hint does not burst. The copy has the classes of the field itself, whatever size and padding the project gave it. */
const COPY = 'invisible h-0 min-h-0! py-0 pe-2.5 overflow-hidden whitespace-nowrap before:content-[attr(data-hint)]'
const look = computed(() => ({
  ...ui,
  root: ['max-w-full shrink-[100] flex-col justify-center', ui?.['root']],
  /* `UInput` keeps the room of a slot whether it holds something or not. WebKit and Chromium have a cross of their own. The margin takes back what
     the cross adds to the padding: without a width of its own the field would grow with the first letter and push its neighbours. */
  base: [
    'self-start pe-7 -me-4.5 text-ellipsis placeholder-shown:me-0 placeholder-shown:pe-2.5 [&::-webkit-search-cancel-button]:hidden',
    ui?.['base'],
  ],
  trailing: ['pe-1', ui?.['trailing']],
}))
</script>

<template>
  <!-- Not `icon`: an empty slot of the cross would show it a second time. -->
  <UInput
    ref="field"
    type="search"
    :model-value="typed"
    :leading-icon="icon ?? icons.search"
    :placeholder="hint"
    :aria-label="hint"
    :aria-keyshortcuts="slash ? '/' : undefined"
    :loading="loading && model !== ''"
    :autofocus="autofocus && hasKeys()"
    :disabled="disabled"
    :ui="look"
    @update:model-value="type"
    @change="model = typed"
    @keydown.esc="onEscape"
  >
    <template #default="{ ui: own }">
      <span
        :class="own.base({ class: [ui?.['base'], COPY] })"
        :data-hint="hint"
      />
    </template>
    <template #trailing>
      <!-- `mousedown`: the press would take the focus first, and the text on its way out would be sent. -->
      <UButton
        v-if="typed !== '' && !disabled"
        color="neutral"
        variant="link"
        size="xs"
        class="relative nuxt-stack-press"
        :icon="icons.close"
        :aria-label="say.clear"
        @mousedown.prevent
        @click="clear"
      />
    </template>
  </UInput>
</template>
