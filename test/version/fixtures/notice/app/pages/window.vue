<script setup lang="ts">
/* A window no taller than what is in it, fields all the way up: it grows with the room the notice asks for. */
const isOpen = ref(true)
</script>

<template>
  <main class="p-4">
    <UModal
      v-model:open="isOpen"
      title="Добавить салон"
    >
      <template #body>
        <div class="flex flex-col gap-3">
          <UInput
            v-for="line in 13"
            :key="line"
            :aria-label="`поле ${line}`"
          />
        </div>
      </template>
      <template #footer><UButton label="Добавить" /></template>
    </UModal>
  </main>
</template>
