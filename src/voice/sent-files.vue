<script lang="ts">
import { shallowReactive } from 'vue'

/* Of the tab: a chat opened again draws its pictures in their shape at once, and the feed does not move. */
const shapes = shallowReactive(new Map<string, number>())
</script>

<script setup lang="ts">
/* THE FILES OF A SENT MESSAGE OR REPLY: recordings with what a machine read in them, pictures in a row that open large, other files as rows.
   The author sees them in the bubbles of the chat, those who answer in their list. */

import { computed, type Directive, shallowRef } from 'vue'

import { UButton, UIcon, ULink } from '#components'

import { ImageIcon } from '../icons.ts'
import { fileCount, sizeWords } from './amounts.ts'
import { AudioIcon, FileIcon, VideoIcon } from './icons.ts'
import Player from './player.vue'
import { isAwaited } from './transcripts.ts'
import type { VoiceFile } from './types.ts'
import Viewer from './viewer.vue'

const {
  files,
  at,
  bubble = false,
} = defineProps<{
  files: readonly VoiceFile[]
  /** When the message or the reply that carries them was sent. */
  at: string
  /** Inside a bubble of the chat: few pictures stand large. */
  bubble?: boolean
}>()

/* Pictures in a row before «+N», and rows before «Ещё N файлов». */
const CELLS = 6
const ROWS = 2

/* Kinds every browser draws. Another one that does not load (HEIC in Chrome) is a row; one of these that does not load has met a bad
   connection and keeps its place in the row of pictures, so nothing moves. */
const DRAWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
const broken = shallowReactive(new Set<string>())
const isPicture = ({ id, type }: VoiceFile): boolean =>
  type.startsWith('image/') && type !== 'image/svg+xml' && (DRAWN.has(type) || !broken.has(id))
const recordings = computed(() => files.filter(({ recording }) => recording !== undefined))
const pictures = computed(() => files.filter((file) => !file.recording && isPicture(file)))
const rows = computed(() => files.filter((file) => !file.recording && !isPicture(file)))

const cells = computed(() => (pictures.value.length > CELLS ? pictures.value.slice(0, CELLS - 1) : pictures.value))
const columns = computed(() => {
  if (!bubble) return 'grid-cols-6 gap-1.5'
  const count = pictures.value.length
  return count === 1 ? 'grid-cols-1' : count === 2 || count === 4 ? 'grid-cols-2 gap-1' : 'grid-cols-3 gap-1'
})
/* A single one, a screenshot as a rule, is whole: what it is sent for may stand at its edge. */
const isAlone = computed(() => bubble && pictures.value.length === 1)
/* Its box takes the picture's own shape once it is known, within bounds: a strip or a tower stays whole inside them. */
function shape({ currentTarget }: Event): void {
  const { id } = pictures.value[0]!
  const { naturalWidth, naturalHeight } = currentTarget as HTMLImageElement
  if (naturalHeight > 0) shapes.set(id, Math.min(3, Math.max(3 / 4, naturalWidth / naturalHeight)))
}
/* Muted words are too pale on the ground of a bubble. */
const quiet = computed(() => (bubble ? 'text-toned' : 'text-muted'))
const isUnfolded = shallowRef(false)
const listed = computed(() => (isUnfolded.value || rows.value.length <= ROWS ? rows.value : rows.value.slice(0, 1)))
const shown = shallowRef<number>()

const kindOf = ({ type }: VoiceFile) =>
  type.startsWith('image/')
    ? ImageIcon
    : type.startsWith('video/')
      ? VideoIcon
      : type.startsWith('audio/')
        ? AudioIcon
        : FileIcon

/* The transcripts that do not fit in three lines. A ref of an element is set before the element is in the page, a directive is told
   when it is. */
const long = shallowReactive(new Set<string>())
const whole = shallowReactive(new Set<string>())
const vMeasured: Directive<HTMLElement, string> = {
  mounted: (element, { value }) => {
    if (element.scrollHeight > element.clientHeight + 1) long.add(value)
  },
}
</script>

<template>
  <div
    v-if="files.length"
    class="flex min-w-0 flex-col gap-2"
  >
    <div
      v-for="file in recordings"
      :key="file.id"
      class="flex flex-col gap-1"
    >
      <Player
        :src="file.url"
        :type="file.type"
        :seconds="file.recording!.seconds"
        :peaks="file.recording!.peaks"
        :plain="bubble"
      />
      <template v-if="file.recording!.transcript">
        <p
          v-measured="file.id"
          class="text-sm wrap-anywhere whitespace-pre-line text-toned"
          :class="!whole.has(file.id) && 'line-clamp-3'"
        >
          «{{ file.recording!.transcript }}»
        </p>
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <UButton
            v-if="long.has(file.id)"
            :label="whole.has(file.id) ? 'Свернуть' : 'Весь текст'"
            :aria-expanded="whole.has(file.id)"
            variant="link"
            size="xs"
            class="p-0 not-dark:text-primary-700"
            :class="bubble && 'dark:text-primary-300'"
            @click="whole.has(file.id) ? whole.delete(file.id) : whole.add(file.id)"
          />
          <span
            class="ms-auto text-[11px]"
            :class="quiet"
            >расшифровано автоматически</span
          >
        </div>
      </template>
      <p
        v-else-if="file.recording!.transcript === ''"
        class="text-xs"
        :class="quiet"
      >
        Речи не слышно
      </p>
      <p
        v-else-if="isAwaited(file, at)"
        class="text-xs"
        :class="quiet"
      >
        Расшифровываем…
      </p>
    </div>

    <ul
      v-if="pictures.length"
      class="grid"
      :class="columns"
      aria-label="Картинки"
    >
      <li
        v-for="(file, index) in cells"
        :key="file.id"
      >
        <button
          type="button"
          class="block w-full overflow-hidden rounded-md bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
          :class="bubble && pictures.length <= 2 ? 'aspect-4/3' : 'aspect-square'"
          :style="isAlone ? { aspectRatio: shapes.get(file.id) } : undefined"
          :aria-label="`Открыть «${file.name}»`"
          @click="shown = index"
        >
          <UIcon
            v-if="broken.has(file.id)"
            :name="ImageIcon"
            class="size-5 text-muted"
          />
          <img
            v-else
            :src="file.url"
            alt=""
            class="size-full"
            :class="isAlone ? 'object-contain' : 'object-cover'"
            @load="isAlone && shape($event)"
            loading="lazy"
            decoding="async"
            @error="broken.add(file.id)"
          />
        </button>
      </li>
      <li v-if="pictures.length > cells.length">
        <button
          type="button"
          class="aspect-square w-full rounded-md bg-elevated text-sm font-semibold text-default focus-visible:outline-2 focus-visible:outline-primary"
          :aria-label="`Ещё картинки: ${pictures.length - cells.length}`"
          @click="shown = cells.length"
        >
          +{{ pictures.length - cells.length }}
        </button>
      </li>
    </ul>

    <ul
      v-if="rows.length"
      class="flex flex-col gap-1"
      aria-label="Файлы"
    >
      <li
        v-for="file in listed"
        :key="file.id"
        class="flex min-w-0 items-start gap-2 text-sm"
      >
        <UIcon
          :name="kindOf(file)"
          class="mt-0.5 size-4 shrink-0 text-muted"
        />
        <ULink
          :to="file.url"
          external
          target="_blank"
          raw
          class="min-w-0 flex-1 rounded-sm wrap-anywhere text-default hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {{ file.name }}
        </ULink>
        <span
          class="shrink-0 text-xs leading-5 tabular-nums"
          :class="quiet"
          >{{ sizeWords(file.size) }}</span
        >
      </li>
    </ul>
    <UButton
      v-if="listed.length < rows.length"
      :label="`Ещё ${fileCount(rows.length - listed.length)}`"
      variant="link"
      size="xs"
      class="self-start p-0 not-dark:text-primary-700"
      :class="bubble && 'dark:text-primary-300'"
      @click="isUnfolded = true"
    />

    <Viewer
      v-model:at="shown"
      :pictures="pictures"
    />
  </div>
</template>
