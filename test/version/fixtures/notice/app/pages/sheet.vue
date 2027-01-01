<script setup lang="ts">
/* A text as tall as the page, its button under it. */
const text = ref('')
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Письмо" /></template>
      <template #body>
        <textarea
          v-model="text"
          aria-label="текст"
          class="border-default flex-1 border"
        />
        <UButton
          label="Отправить письмо"
          class="self-end"
        />
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
