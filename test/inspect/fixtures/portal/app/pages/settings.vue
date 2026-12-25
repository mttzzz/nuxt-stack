<script setup lang="ts">
/* Поломки: окно молчит об отказе записи, а менеджеру страница открыта, хотя настройки ему не отдают. */
const { data, error } = useRead<{ city: string }>('/api/settings')
const isOpen = ref(false)
const name = ref('')
const isBusy = ref(false)

async function create() {
  if (isBusy.value) return
  isBusy.value = true
  await $fetch('/api/settings', { method: 'POST', body: { name: name.value } }).catch(() => {})
  isBusy.value = false
}
</script>

<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Настройки" /></template>
    <template #body>
      <p
        v-if="error"
        role="alert"
      >
        Не удалось загрузить настройки
      </p>
      <p v-else>Город: {{ data?.city }}</p>
      <UModal
        v-model:open="isOpen"
        title="Новый склад"
        description="Название увидят менеджеры"
      >
        <UButton
          class="w-fit"
          label="Добавить склад"
        />
        <template #body>
          <UFormField label="Название"><UInput v-model="name" /></UFormField>
        </template>
        <template #footer>
          <UButton
            label="Создать"
            @click="create"
          />
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
