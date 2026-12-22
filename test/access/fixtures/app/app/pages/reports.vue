<script setup lang="ts">
definePageMeta({ ability: 'viewReports' })

if (import.meta.client && localStorage.getItem('homeData')) await $fetch('/api/journal', { retry: 0 })
</script>

<template>
  <h1>Отчёты</h1>
</template>
