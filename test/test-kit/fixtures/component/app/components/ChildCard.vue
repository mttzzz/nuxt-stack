<script setup lang="ts">
defineProps<{ title: string }>()
</script>
<template>
  <article>{{ formatTitle(title) }}</article>
</template>
