<script setup lang="ts">
/* THE PICTURE ON A PROFILE: the large circle with «Загрузить фото» or «Изменить», and «Убрать»; a file may be dropped onto it. The window
   comes from the network only when it is wanted. */

import { type Component, computed, markRaw, shallowRef, useTemplateRef, watch } from 'vue'

import { UButton } from '#components'

import { providedAccess, userOf } from '../access/client/store.ts'
import { isFields } from '../errors/fields.ts'
import { ImageIcon } from '../icons.ts'
import { OWN_VISIT } from '../people/visit.ts'
import PersonAvatar from './person.vue'
import { AVATAR_ROUTE } from './types.ts'

const {
  name,
  image = undefined,
  owner = undefined,
} = defineProps<{
  name: string
  image?: string | null | undefined
  /** Whose picture, when not the signed-in person's own: a person's id, `salon:12`. */
  owner?: string | undefined
}>()
const emit = defineEmits<{ saved: [image: string | null] }>()

/* What was saved here, until the project's own data brings it. */
const saved = shallowRef<string | null>()
watch([() => image, () => owner], () => (saved.value = undefined))
const shown = computed(() => (saved.value === undefined ? (image ?? null) : saved.value))

const access = providedAccess()
/* In an «enter as» visit the server refuses every change: nothing is offered. */
const isVisit = computed(() => {
  const data = access?.session.value.data
  return isFields(data) && isFields(data.session) && typeof data.session.impersonatedBy === 'string'
})

const address = computed(() =>
  owner === undefined ? `${AVATAR_ROUTE}/mine` : `${AVATAR_ROUTE}/of/${encodeURIComponent(owner)}`,
)

const Window = shallowRef<Component>()
const isLoading = shallowRef(false)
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
async function show(chosen: File | undefined): Promise<void> {
  file.value = chosen
  isRemoving.value = chosen === undefined
  await load()
  isOpen.value = Window.value !== undefined
}

const input = useTemplateRef<HTMLInputElement>('input')
function choose(): void {
  void load()
  /* Within the press itself: a browser opens no file dialog later. */
  input.value!.click()
}
function picked(): void {
  const [first] = input.value!.files ?? []
  /* The same file chosen again is a change again. */
  input.value!.value = ''
  if (first) void show(first)
}

const isOver = shallowRef(false)
function over(event: DragEvent): void {
  if (isVisit.value || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  isOver.value = true
}
function leave({ currentTarget, relatedTarget }: DragEvent): void {
  if (!(currentTarget as Node).contains(relatedTarget as Node | null)) isOver.value = false
}
function drop(event: DragEvent): void {
  if (isVisit.value || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  isOver.value = false
  const [dropped] = event.dataTransfer.files
  if (dropped) void show(dropped)
}

function done(next: string | null): void {
  saved.value = next
  /* One's own picture is also in the header and the menu: they read it from the session. */
  if (access && (owner === undefined || owner === userOf(access.session.value)?.id)) void access.session.value.refetch()
  emit('saved', next)
}
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-4 rounded-lg"
    :class="isOver && 'outline-2 outline-offset-4 outline-primary outline-dashed'"
    data-nuxt-stack-avatar-edit
    @dragover="over"
    @dragleave="leave"
    @drop="drop"
  >
    <PersonAvatar
      :name="name"
      :image="shown"
      :size="112"
      :alt="shown ? (owner === undefined ? 'Ваше фото' : `Фото: ${name}`) : undefined"
    />
    <p
      v-if="isVisit"
      class="min-w-48 flex-1 text-sm text-muted"
    >
      {{ owner === undefined ? OWN_VISIT : 'Вы вошли под чужим именем: фото меняют только из своего входа' }}
    </p>
    <div
      v-else
      class="flex min-w-0 flex-col items-start gap-2"
    >
      <div class="flex flex-wrap gap-2">
        <UButton
          :label="shown ? 'Изменить' : 'Загрузить фото'"
          :aria-label="shown ? 'Изменить фото' : undefined"
          :icon="ImageIcon"
          color="neutral"
          variant="outline"
          :loading="isLoading"
          @click="choose"
        />
        <UButton
          v-if="shown"
          label="Убрать"
          aria-label="Убрать фото"
          color="error"
          variant="ghost"
          @click="show(undefined)"
        />
      </div>
      <p
        v-if="isUnopened"
        role="alert"
        class="text-sm text-error"
      >
        Не открылось: нет связи. Обновите страницу, когда она вернётся.
      </p>
      <input
        ref="input"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        class="hidden"
        @change="picked"
      />
    </div>
    <component
      :is="Window"
      v-if="Window"
      v-model:open="isOpen"
      v-model:file="file"
      v-model:removing="isRemoving"
      :address="address"
      :title="owner === undefined ? 'Ваше фото' : `Фото: ${name}`"
      :has-picture="shown !== null"
      @saved="done"
      @choose="choose"
    />
  </div>
</template>
