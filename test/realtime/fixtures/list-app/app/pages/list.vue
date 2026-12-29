<script setup lang="ts">
const isShown = ref(true)
</script>

<template>
  <main class="flex h-dvh flex-1 flex-col">
    <button @click="isShown = !isShown">Список</button>
    <KeepAlive><ClaimsList v-if="isShown" /></KeepAlive>
  </main>
</template>
