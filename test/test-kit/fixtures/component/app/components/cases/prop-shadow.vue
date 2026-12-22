<script setup lang="ts">
defineProps<{ readonly?: boolean }>()
</script>
<template>
  <p>{{ readonly ? 'только чтение' : 'правится' }}</p>
</template>
