<script setup lang="ts">
import ThemeButton from '@mttzzz/nuxt-stack/sidebar/theme-button'
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

import { PAGES } from '~/menu'
</script>

<!-- A portal without a sidebar: all it has is a header. -->
<template>
  <div class="flex h-dvh flex-col">
    <header class="flex h-14 flex-none items-center gap-3 border-b border-default bg-muted px-4">
      <strong class="text-highlighted">my-app</strong>
      <div class="ms-auto flex items-center gap-1">
        <VoiceMenu
          bar
          :pages="PAGES"
        />
        <ThemeButton />
        <UAvatar
          text="АК"
          size="md"
          class="ms-1"
        />
      </div>
    </header>
    <slot />
  </div>
</template>
