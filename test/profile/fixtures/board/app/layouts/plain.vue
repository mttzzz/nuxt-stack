<script setup lang="ts">
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

const hasVoice = useRuntimeConfig().public.hasVoice
</script>

<template>
  <main>
    <h1 class="sr-only">Профиль</h1>
    <slot />
    <div class="sr-only">
      <VoiceMenu
        v-if="hasVoice"
        bar
        :pages="[{ label: 'Профиль', to: '/' }]"
      />
    </div>
  </main>
</template>
