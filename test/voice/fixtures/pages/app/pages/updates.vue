<script setup lang="ts">
import VoiceFeed from '@mttzzz/nuxt-stack/voice/feed'

definePageMeta({ title: 'Что нового' })
</script>

<template>
  <VoiceFeed :pages="MENU" />
</template>
