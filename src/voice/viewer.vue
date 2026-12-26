<script setup lang="ts">
/* THE PICTURES OF A MESSAGE, one at a time over the page: arrows, the keyboard, a swipe on a phone; Esc closes. */

import { useAppConfig } from 'nuxt/app'
import { computed, shallowRef, watch } from 'vue'

import { UButton, UModal } from '#components'

import type { VoiceFile } from './types.ts'

const { pictures } = defineProps<{ pictures: readonly VoiceFile[] }>()
/** The picture shown; none: closed. */
const at = defineModel<number | undefined>('at', { required: true })

const { icons } = useAppConfig().ui
const current = computed(() => (at.value === undefined ? undefined : pictures[at.value]))
const isBroken = shallowRef(false)
watch(current, () => (isBroken.value = false))

const turn = (by: number): void => {
  if (at.value !== undefined) at.value = (at.value + by + pictures.length) % pictures.length
}

/* A finger moved sideways turns the page. */
let from: number | undefined
function release({ clientX }: PointerEvent): void {
  if (from !== undefined && Math.abs(clientX - from) > 40) turn(clientX < from ? 1 : -1)
  from = undefined
}

const events = {
  onKeydown({ key }: KeyboardEvent) {
    if (key === 'ArrowLeft') turn(-1)
    else if (key === 'ArrowRight') turn(1)
  },
}
</script>

<template>
  <UModal
    :open="current !== undefined"
    :title="`Картинка ${(at ?? 0) + 1} из ${pictures.length}`"
    :description="current?.name"
    :close="{ 'aria-label': 'Закрыть' }"
    :content="events"
    :ui="{ content: 'max-w-4xl', body: 'p-2 sm:p-4', description: 'wrap-anywhere' }"
    @update:open="(open: boolean) => open || (at = undefined)"
  >
    <template #body>
      <div
        class="relative flex min-h-40 touch-pan-y items-center justify-center select-none"
        @pointerdown="from = $event.clientX"
        @pointerup="release"
      >
        <p
          v-if="isBroken"
          class="px-12 py-10 text-center text-sm text-muted"
        >
          Браузер не показывает эту картинку. Откройте файл целиком.
        </p>
        <img
          v-else-if="current"
          :key="current.url"
          :src="current.url"
          :alt="current.name"
          class="max-h-[70dvh] max-w-full rounded-md object-contain"
          draggable="false"
          @error="isBroken = true"
        />
        <template v-if="pictures.length > 1">
          <UButton
            :icon="icons.chevronLeft"
            aria-label="Предыдущая картинка"
            color="neutral"
            variant="subtle"
            class="absolute start-0 rounded-full"
            square
            @click="turn(-1)"
          />
          <UButton
            :icon="icons.chevronRight"
            aria-label="Следующая картинка"
            color="neutral"
            variant="subtle"
            class="absolute end-0 rounded-full"
            square
            @click="turn(1)"
          />
        </template>
      </div>
    </template>
    <template #footer>
      <UButton
        :to="current?.url"
        external
        target="_blank"
        label="Открыть файл"
        color="neutral"
        variant="link"
        class="px-0"
      />
    </template>
  </UModal>
</template>
