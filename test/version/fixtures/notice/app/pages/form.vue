<script setup lang="ts">
/* A long form whose buttons stick to the bottom edge, and a window with buttons of its own. */
const isOpen = ref(false)
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel :ui="{ body: 'pb-0 sm:pb-0' }">
      <template #header><UDashboardNavbar title="Договор" /></template>
      <template #body>
        <UFormField
          v-for="line in 20"
          :key="line"
          :label="`Поле ${line}`"
        >
          <UInput class="w-full" />
        </UFormField>
        <div
          data-testid="submit-bar"
          class="bg-default border-default sticky bottom-0 flex justify-end gap-2 border-t py-3"
        >
          <UButton
            label="Окно"
            variant="outline"
            @click="isOpen = true"
          />
          <UButton label="Сохранить" />
        </div>
      </template>
    </UDashboardPanel>
    <UModal
      v-model:open="isOpen"
      title="Новый договор"
      fullscreen
    >
      <template #body><UInput aria-label="номер" /></template>
      <template #footer><UButton label="Создать" /></template>
    </UModal>
  </UDashboardGroup>
</template>
