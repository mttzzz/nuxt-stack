<script setup lang="ts">
/* FILES NOT SENT YET, above the field or on their way in a bubble: recordings to listen to, pictures as small copies, other files as rows;
   above the field each can be taken away. Many fold. */

import { useAppConfig } from 'nuxt/app'
import { computed, shallowRef, watch } from 'vue'

import { UButton, UIcon } from '#components'

import { ImageIcon } from '../icons.ts'
import { fileCount, sizeWords } from './amounts.ts'
import { clockWords } from './clock.ts'
import type { Attached } from './draft.ts'
import { AudioIcon, FileIcon, VideoIcon } from './icons.ts'
import Player from './player.vue'
import { copyOf, soundOf, wantCopy } from './thumbs.ts'

const { files, readonly = false } = defineProps<{
  files: readonly Attached[]
  /** Already on their way. */
  readonly?: boolean
}>()
const emit = defineEmits<{ remove: [gone: Attached] }>()

const { icons } = useAppConfig().ui

/* Two rows of four pictures, four rows of files. */
const CELLS = 8
const ROWS = 4

const isImage = ({ type }: File): boolean => type.startsWith('image/') || type === ''
watch(
  () => files,
  (all) => {
    for (const { file, recording } of all) if (!recording && isImage(file)) wantCopy(file)
  },
  { immediate: true },
)

/* What the browser could not draw is a row, not a broken picture. */
const isPicture = ({ file }: Attached): boolean => isImage(file) && copyOf(file) !== null
const recordings = computed(() => files.filter(({ recording }) => recording !== undefined))
const pictures = computed(() => files.filter((one) => !one.recording && isPicture(one)))
const rows = computed(() => files.filter((one) => !one.recording && !isPicture(one)))

const isGridOpen = shallowRef(false)
const isListOpen = shallowRef(false)
const cells = computed(() =>
  isGridOpen.value || pictures.value.length <= CELLS ? pictures.value : pictures.value.slice(0, CELLS - 1),
)
const listed = computed(() => (isListOpen.value || rows.value.length <= ROWS ? rows.value : rows.value.slice(0, ROWS)))

const kindOf = ({ type, name }: File) =>
  type.startsWith('image/') || /\.hei[cf]$/iu.test(name)
    ? ImageIcon
    : type.startsWith('video/')
      ? VideoIcon
      : type.startsWith('audio/')
        ? AudioIcon
        : FileIcon

/* Names of pictures from a phone repeat: the file itself keeps the keys apart. */
const keys = new WeakMap<File, number>()
let last = 0
function keyOf(file: File): number {
  let key = keys.get(file)
  if (key === undefined) keys.set(file, (key = ++last))
  return key
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2">
    <Player
      v-for="one in recordings"
      :key="keyOf(one.file)"
      :src="soundOf(one.file)"
      :type="one.file.type"
      :seconds="one.recording!.seconds"
      :peaks="one.recording!.peaks"
      :plain="readonly"
    >
      <UButton
        v-if="!readonly"
        :icon="icons.close"
        :aria-label="`Удалить запись ${clockWords(one.recording!.seconds)}`"
        color="neutral"
        variant="ghost"
        size="xs"
        square
        @click="emit('remove', one)"
      />
    </Player>

    <ul
      v-if="pictures.length"
      class="grid grid-cols-4 gap-2"
      aria-label="Картинки"
    >
      <li
        v-for="one in cells"
        :key="keyOf(one.file)"
        class="relative aspect-5/4 overflow-hidden rounded-md bg-elevated"
      >
        <img
          v-if="copyOf(one.file)"
          :src="copyOf(one.file)!"
          :alt="one.file.name"
          class="size-full object-cover"
        />
        <span
          v-else
          class="sr-only"
        >
          {{ one.file.name }}
        </span>
        <UButton
          v-if="!readonly"
          :icon="icons.close"
          :aria-label="`Убрать «${one.file.name}»`"
          color="neutral"
          variant="solid"
          size="xs"
          class="absolute end-1 top-1 rounded-full opacity-90"
          square
          @click="emit('remove', one)"
        />
      </li>
      <li
        v-if="pictures.length > cells.length"
        class="aspect-5/4"
      >
        <button
          type="button"
          class="size-full rounded-md bg-elevated text-sm font-semibold text-default focus-visible:outline-2 focus-visible:outline-primary"
          @click="isGridOpen = true"
        >
          ещё {{ pictures.length - cells.length }}
        </button>
      </li>
    </ul>

    <ul
      v-if="rows.length"
      class="flex flex-col"
      aria-label="Файлы"
    >
      <li
        v-for="one in listed"
        :key="keyOf(one.file)"
        class="flex min-w-0 items-center gap-2 text-sm"
      >
        <UIcon
          :name="kindOf(one.file)"
          class="size-4 shrink-0"
          :class="readonly ? 'text-toned' : 'text-muted'"
        />
        <span class="min-w-0 flex-1 wrap-anywhere text-default">{{ one.file.name }}</span>
        <span
          class="shrink-0 text-xs tabular-nums"
          :class="readonly ? 'text-toned' : 'text-muted'"
          >{{ sizeWords(one.file.size) }}</span
        >
        <UButton
          v-if="!readonly"
          :icon="icons.close"
          :aria-label="`Убрать «${one.file.name}»`"
          color="neutral"
          variant="ghost"
          size="xs"
          square
          @click="emit('remove', one)"
        />
      </li>
    </ul>
    <UButton
      v-if="listed.length < rows.length"
      :label="`Ещё ${fileCount(rows.length - listed.length)}`"
      variant="link"
      size="xs"
      class="self-start p-0 not-dark:text-primary-700"
      :class="readonly && 'dark:text-primary-300'"
      @click="isListOpen = true"
    />
  </div>
</template>
