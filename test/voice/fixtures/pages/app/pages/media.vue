<script setup lang="ts">
definePageMeta({ title: 'Раздел' })
const route = useRoute()
</script>

<template>
  <p data-testid="page">{{ route.fullPath }}</p>
</template>
