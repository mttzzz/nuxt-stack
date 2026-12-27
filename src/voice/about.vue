<script lang="ts">
import type { Component } from 'vue'

import type { VoiceAttachment } from './types.ts'

/** A line that attaches itself, with the icon the package draws for its own. */
export type AttachedLine = VoiceAttachment & { drawn?: Component }
</script>

<script setup lang="ts">
/* «О СТРАНИЦЕ …»: what a new message will be about, and behind it the choice of the page and what goes with the message. Above the field
   only when the words will start a new message. */

import { useAppConfig } from 'nuxt/app'

import { UButton, UIcon, UPopover, URadioGroup } from '#components'

import { FileIcon } from './icons.ts'

const { choices, page, lines } = defineProps<{
  choices: { label: string; value: string }[]
  /** The page chosen, in the words of the menu; `undefined`: the whole portal. */
  page: string | undefined
  lines: readonly AttachedLine[]
}>()
const about = defineModel<string>({ required: true })
const emit = defineEmits<{ remove: [label: string] }>()

const { icons } = useAppConfig().ui
</script>

<template>
  <UPopover :content="{ side: 'top', align: 'start' }">
    <UButton
      color="neutral"
      variant="soft"
      size="xs"
      :icon="FileIcon"
      :trailing-icon="icons.chevronDown"
      class="max-w-full self-start rounded-full"
      data-voice-about-chip
    >
      <span
        class="truncate"
        :title="page"
      >
        {{ page === undefined ? 'Обо всём' : 'О странице' }}
        <strong class="text-highlighted">{{ page ?? 'портале' }}</strong>
      </span>
    </UButton>
    <template #content>
      <div
        class="flex max-h-(--reka-popover-content-available-height) w-72 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto p-3"
        data-voice-about
      >
        <URadioGroup
          v-model="about"
          :items="choices"
          legend="О какой странице"
        />
        <div
          v-if="lines.length"
          class="border-default border-t pt-2"
        >
          <p class="text-muted mb-1 text-xs font-medium">Приложится само</p>
          <ul
            class="text-sm"
            aria-label="Приложится само"
          >
            <li
              v-for="line in lines"
              :key="line.label"
              class="flex items-center gap-2 py-0.5"
            >
              <UIcon
                v-if="line.drawn ?? line.icon"
                :name="line.drawn ?? line.icon!"
                class="text-muted size-4 shrink-0"
              />
              <span
                v-else
                class="size-4 shrink-0"
              />
              <span class="text-muted w-20 shrink-0 wrap-anywhere">{{ line.label }}</span>
              <span class="text-highlighted min-w-0 flex-1 wrap-anywhere">{{ line.value }}</span>
              <UButton
                :icon="icons.close"
                :aria-label="`Не прикладывать: ${line.label}`"
                color="neutral"
                variant="ghost"
                size="xs"
                class="text-muted"
                square
                @click="emit('remove', line.label)"
              />
            </li>
          </ul>
        </div>
      </div>
    </template>
  </UPopover>
</template>
