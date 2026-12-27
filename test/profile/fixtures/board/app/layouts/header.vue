<script setup lang="ts">
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

import { currentPortal } from '../data/current'

const portal = currentPortal()
const hasVoice = useRuntimeConfig().public.hasVoice
</script>

<template>
  <div class="min-h-dvh bg-elevated/40 dark:bg-default">
    <header class="flex h-16 items-center justify-between gap-4 border-b border-default bg-default px-4 sm:px-6">
      <span class="truncate font-semibold text-highlighted">{{ portal.title }}</span>
      <VoiceMenu
        v-if="hasVoice"
        bar
        :pages="[{ label: 'Профиль', to: '/' }]"
      />
    </header>
    <main class="p-3 sm:p-6 lg:p-8">
      <h1 class="sr-only">Профиль</h1>
      <slot />
    </main>
  </div>
</template>
