<script setup lang="ts">
const ticks = ref(0)
const idle = ref('занят')

onMounted(() => {
  setInterval(() => (ticks.value += 1), 1000)
  requestIdleCallback(() => (idle.value = 'простой'))
  cancelIdleCallback(requestIdleCallback(() => (idle.value = 'отменённый')))
})
</script>
<template>
  <p>{{ ticks }} {{ idle }}</p>
</template>
