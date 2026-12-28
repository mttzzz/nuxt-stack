<script lang="ts">
/* Of all the players of the tab: one recording plays at a time. */
let playing: HTMLAudioElement | undefined
</script>

<script setup lang="ts">
/* A VOICE RECORDING: play and pause, the wave as the control of the position, the time. A `webm` of a recorder does not say its length, so
   the length is the `seconds` the tab measured. A browser that cannot play the kind offers to download it; a file that did not come is asked
   for once more by itself, then by the person. */

import { useAppConfig } from 'nuxt/app'
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue'

import { UButton } from '#components'

import { clockWords } from './clock.ts'
import { DownloadIcon, PauseIcon, PlayIcon } from './icons.ts'

const {
  src,
  type,
  seconds,
  peaks,
  plain = false,
} = defineProps<{
  src: string
  /** The mime type of the file. */
  type: string
  seconds: number
  /** Loudness along the recording, 0-100. */
  peaks: readonly number[]
  /** Inside a bubble of the chat: without a ground of its own. */
  plain?: boolean
}>()
defineSlots<{ default?: () => unknown }>()

const { icons } = useAppConfig().ui
const audio = useTemplateRef<HTMLAudioElement>('audio')
const position = shallowRef(0)
const isPlaying = shallowRef(false)
const isUnplayable = shallowRef(false)
/* The file did not come twice in a row: a link that broke, or a kind the browser has promised to play and cannot. */
const isLost = shallowRef(false)
const AGAIN_MS = 1000
let again: ReturnType<typeof setTimeout> | undefined
let hasFailed = false

onMounted(() => {
  isUnplayable.value = type !== '' && audio.value!.canPlayType(type) === ''
})
onBeforeUnmount(() => clearTimeout(again))

/* A recorder that could not measure leaves a flat wave. */
const bars = computed(() => (peaks.length > 0 ? peaks : Array.from({ length: 48 }, () => 20)))
const words = computed(() => `${clockWords(position.value)} из ${clockWords(seconds)}`)

async function toggle(): Promise<void> {
  const element = audio.value!
  if (!element.paused) {
    element.pause()
    return
  }
  /* A file that does not play says so by its `error`; a play cut short by a pause says nothing. */
  await element.play().catch(() => {})
}
async function reload(isWanted: boolean): Promise<void> {
  const element = audio.value!
  isLost.value = false
  element.load()
  element.currentTime = position.value
  if (isWanted) await element.play().catch(() => {})
}
/* Neither a storage that did not answer for a moment nor a tunnel is a reason to give the recording up. */
function failed(): void {
  const isWanted = isPlaying.value
  isPlaying.value = false
  if (hasFailed) {
    isLost.value = true
    return
  }
  hasFailed = true
  again = setTimeout(() => void reload(isWanted), AGAIN_MS)
}
function started(): void {
  if (playing !== audio.value) playing?.pause()
  playing = audio.value!
  isPlaying.value = true
}
function ended(): void {
  position.value = 0
  audio.value!.currentTime = 0
}

function seek(to: number): void {
  position.value = Math.min(Math.max(to, 0), seconds)
  /* Before the file is here this is where it starts. */
  audio.value!.currentTime = position.value
}
function seekAt({ currentTarget, clientX }: PointerEvent): void {
  const { left, width } = (currentTarget as HTMLElement).getBoundingClientRect()
  seek(((clientX - left) / width) * seconds)
}
function press(event: PointerEvent): void {
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  seekAt(event)
}
function drag(event: PointerEvent): void {
  if (event.buttons & 1) seekAt(event)
}
function key(event: KeyboardEvent): void {
  const step = Math.max(1, Math.round(seconds / 20))
  const to: Record<string, number> = {
    ArrowRight: position.value + step,
    ArrowUp: position.value + step,
    ArrowLeft: position.value - step,
    ArrowDown: position.value - step,
    PageUp: position.value + step * 4,
    PageDown: position.value - step * 4,
    Home: 0,
    End: seconds,
  }
  if (event.key in to) seek(to[event.key]!)
  else if (event.key === ' ' || event.key === 'Enter') void toggle()
  else return
  event.preventDefault()
}
</script>

<template>
  <div
    class="flex min-w-0 items-center gap-2.5"
    :class="plain ? 'w-60 max-w-full py-0.5' : 'rounded-lg bg-elevated px-2.5 py-2'"
    data-voice-player
  >
    <template v-if="!isUnplayable && !isLost">
      <UButton
        :icon="isPlaying ? PauseIcon : PlayIcon"
        :aria-label="isPlaying ? 'Пауза' : `Слушать запись ${clockWords(seconds)}`"
        class="shrink-0 rounded-full"
        size="sm"
        square
        @click="toggle"
      />
      <div
        class="flex h-8 min-w-0 flex-1 cursor-pointer touch-pan-y items-center justify-between gap-px rounded-sm focus-visible:outline-2 focus-visible:outline-primary"
        role="slider"
        tabindex="0"
        aria-label="Место в записи"
        aria-valuemin="0"
        :aria-valuemax="seconds"
        :aria-valuenow="Math.round(position)"
        :aria-valuetext="words"
        @keydown="key"
        @pointerdown="press"
        @pointermove="drag"
      >
        <span
          v-for="(peak, at) in bars"
          :key="at"
          class="max-w-0.75 min-w-px flex-1 rounded-full bg-primary"
          :class="(at + 0.5) / bars.length > position / seconds && 'opacity-35'"
          :style="{ height: `${Math.max(8, peak)}%` }"
        />
      </div>
      <span class="shrink-0 text-xs text-toned tabular-nums">{{ clockWords(position > 0 ? position : seconds) }}</span>
    </template>
    <template v-else>
      <UButton
        :to="src"
        external
        download
        :icon="DownloadIcon"
        :label="`Скачать запись, ${clockWords(seconds)}`"
        color="neutral"
        variant="outline"
        size="sm"
        :class="isLost || 'me-auto'"
      />
      <UButton
        v-if="isLost"
        :icon="icons.reload"
        aria-label="Запись не загрузилась. Повторить"
        color="neutral"
        variant="ghost"
        size="sm"
        square
        class="me-auto"
        @click="() => reload(true)"
      />
    </template>
    <slot />
    <audio
      ref="audio"
      :src="src"
      preload="none"
      @play="started"
      @pause="isPlaying = false"
      @timeupdate="position = audio!.currentTime"
      @ended="ended"
      @canplay="hasFailed = false"
      @error="failed"
    />
  </div>
</template>
