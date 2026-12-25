<script setup lang="ts">
defineProps<{ value: number }>()
</script>

<template>
  <b>{{ formatPrice(value) }}</b>
</template>
