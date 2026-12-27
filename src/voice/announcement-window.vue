<script setup lang="ts">
/* THE WINDOW of an announced entry: what people see, and what the administrator looks at before launching it. */

import { useAppConfig } from 'nuxt/app'

import { UButton, UModal } from '#components'

import VoiceBody from './body.vue'
import { dayWords } from './dates.ts'
import type { NewsEntry } from './types.ts'

const { entry } = defineProps<{ entry: NewsEntry }>()
const open = defineModel<boolean>('open', { default: false })
const { icons } = useAppConfig().ui
</script>

<template>
  <UModal
    v-model:open="open"
    :title="entry.title"
    :description="`Что нового · ${dayWords(entry.date)}`"
    :ui="{ footer: 'flex-wrap justify-end' }"
  >
    <template #body>
      <VoiceBody
        :html="entry.html"
        @navigate="open = false"
      />
    </template>
    <template #footer>
      <UButton
        label="Понятно"
        :color="entry.to ? 'neutral' : 'primary'"
        :variant="entry.to ? 'outline' : 'solid'"
        @click="open = false"
      />
      <!-- What the window is about is its main button. -->
      <UButton
        v-if="entry.to"
        :to="entry.to"
        :label="entry.try ?? 'Попробовать'"
        :trailing-icon="icons.arrowRight"
        @click="open = false"
      />
    </template>
  </UModal>
</template>
