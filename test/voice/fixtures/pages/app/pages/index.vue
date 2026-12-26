<script setup lang="ts">
definePageMeta({ title: 'Главная' })
const open = ref(false)
</script>

<template>
  <div>
    <UModal
      v-model:open="open"
      title="Своё окно"
      description="Окно самого портала"
    >
      <UButton label="Открыть своё окно" />
      <template #body>Здесь работают.</template>
    </UModal>
    <UButton
      to="/updates"
      label="К обновлениям"
      variant="link"
    />
  </div>
</template>
