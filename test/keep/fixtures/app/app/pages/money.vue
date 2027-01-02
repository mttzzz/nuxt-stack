<script setup lang="ts">
const isOpen = ref(false)
const isOwnOpen = ref(false)
</script>

<template>
  <main class="p-4">
    <UButton
      label="Пополнить"
      @click="isOpen = true"
    />
    <UButton
      label="Пополнить иначе"
      @click="isOwnOpen = true"
    />
    <PayWindow
      v-model:open="isOpen"
      workspace-id="w1"
    />
    <PayWindow
      v-model:open="isOwnOpen"
      workspace-id="w2"
      own
    />
  </main>
</template>
