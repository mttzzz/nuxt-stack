<script setup lang="ts">
/* THE PICTURE ON A PROFILE: the large circle with «Загрузить фото» or «Изменить», and «Убрать»; a file may be dropped onto it. */

import { computed, shallowRef, useTemplateRef, watch } from 'vue'

import { UButton } from '#components'

import { isVisiting } from '../access/client/store.ts'
import { ImageIcon } from '../icons.ts'
import { OWN_VISIT } from '../people/visit.ts'
import PersonAvatar from './person.vue'
import PictureChange from './picture-change.vue'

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
const isVisit = computed(isVisiting)

const picture = useTemplateRef<{
  choose: () => void
  show: (file: File | undefined) => Promise<void>
  isLoading: boolean
  isUnopened: boolean
}>('picture')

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
  if (dropped) void picture.value?.show(dropped)
}

function done(next: string | null): void {
  saved.value = next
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
          :loading="picture?.isLoading"
          @click="picture?.choose()"
        />
        <UButton
          v-if="shown"
          label="Убрать"
          aria-label="Убрать фото"
          color="error"
          variant="ghost"
          @click="picture?.show(undefined)"
        />
      </div>
      <p
        v-if="picture?.isUnopened"
        role="alert"
        class="text-sm text-error"
      >
        Не открылось: нет связи. Обновите страницу, когда она вернётся.
      </p>
      <PictureChange
        ref="picture"
        :name="name"
        :owner="owner"
        @saved="done"
      />
    </div>
  </div>
</template>
