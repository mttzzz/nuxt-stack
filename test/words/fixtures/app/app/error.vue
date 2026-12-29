<script setup lang="ts">
import type { NuxtError } from 'nuxt/app'

defineProps<{ error: NuxtError }>()
</script>

<template>
  <h1>{{ error.statusCode }}: {{ error.message }}</h1>
</template>
