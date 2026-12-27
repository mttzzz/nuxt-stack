<script setup lang="ts">
/* CHOOSING AND TAKING AWAY A PICTURE: the file dialog and the window of the picture, for whoever offers it. The window comes from the
   network only when it is wanted. */

import { type Component, computed, markRaw, shallowRef, useTemplateRef } from 'vue'

import { providedAccess, userOf } from '../access/client/store.ts'
import { AVATAR_ROUTE } from './types.ts'

const { name, owner = undefined } = defineProps<{
  name: string
  /** Whose picture, when not the signed-in person's own: a person's id, `salon:12`. */
  owner?: string | undefined
}>()
/** The address of the saved picture; `null`: it was taken away. */
const emit = defineEmits<{ saved: [image: string | null] }>()

const access = providedAccess()
const address = computed(() =>
  owner === undefined ? `${AVATAR_ROUTE}/mine` : `${AVATAR_ROUTE}/of/${encodeURIComponent(owner)}`,
)

const Window = shallowRef<Component>()
const isLoading = shallowRef(false)
/* The window did not come from the network. */
const isUnopened = shallowRef(false)
const isOpen = shallowRef(false)
const file = shallowRef<File>()
const isRemoving = shallowRef(false)

async function load(): Promise<void> {
  if (Window.value) return
  isLoading.value = true
  isUnopened.value = false
  try {
    Window.value = markRaw((await import('./edit-window.vue')).default)
  } catch {
    isUnopened.value = true
  } finally {
    isLoading.value = false
  }
}
/** With a file the window crops it; without one it asks before the picture is taken away. */
async function show(chosen: File | undefined): Promise<void> {
  file.value = chosen
  isRemoving.value = chosen === undefined
  await load()
  isOpen.value = Window.value !== undefined
}

const input = useTemplateRef<HTMLInputElement>('input')
/** Call it within the press itself: a browser opens no file dialog later. */
function choose(): void {
  void load()
  input.value!.click()
}
function picked(): void {
  const [first] = input.value!.files ?? []
  /* The same file chosen again is a change again. */
  input.value!.value = ''
  if (first) void show(first)
}

function done(next: string | null): void {
  /* One's own picture is also in the header and the menu: they read it from the session. */
  if (access && (owner === undefined || owner === userOf(access.session.value)?.id)) void access.session.value.refetch()
  emit('saved', next)
}

defineExpose({ choose, show, isLoading, isUnopened })
</script>

<template>
  <input
    ref="input"
    type="file"
    accept="image/jpeg,image/png,image/webp"
    class="hidden"
    @change="picked"
  />
  <component
    :is="Window"
    v-if="Window"
    v-model:open="isOpen"
    v-model:file="file"
    v-model:removing="isRemoving"
    :address="address"
    :title="owner === undefined ? 'Ваше фото' : `Фото: ${name}`"
    @saved="done"
    @choose="choose"
  />
</template>
