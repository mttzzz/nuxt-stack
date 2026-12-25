<script setup lang="ts">
import type { NuxtError } from 'nuxt/app'

const { error } = defineProps<{ error: NuxtError }>()
useHead({ title: `Ошибка ${error.statusCode}` })
</script>

<template>
  <h1>Ошибка {{ error.statusCode }}: {{ error.message }}</h1>
</template>
