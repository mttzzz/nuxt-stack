<script setup lang="ts">
/* A window with its button at the bottom: on a phone the notice lies over it. */
const isOpen = ref(true)
onMounted(() => Object.assign(Reflect.get(window, 'act'), { window: () => (isOpen.value = true) }))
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
