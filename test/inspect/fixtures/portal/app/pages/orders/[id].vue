<script setup lang="ts">
/* Поломка: забытое поле показано как `undefined`. Форма и сбой чтения сделаны верно. */
const { id } = useRoute('orders-id').params
const { data, error } = useRead<{ client: string; store: string }>(`/api/orders/${id}`)
const state = reactive({ client: '' })
const problem = ref('')
const isBusy = ref(false)
watch(data, (order) => {
  if (order) state.client = order.client
})

async function save() {
  if (isBusy.value) return
  isBusy.value = true
  problem.value = ''
  try {
    await $fetch(`/api/orders/${id}`, { method: 'PATCH', body: state })
  } catch {
    problem.value = 'Не удалось сохранить, попробуйте ещё раз'
  }
  isBusy.value = false
}
</script>

<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Заказ" /></template>
    <template #body>
      <p
        v-if="error"
        role="alert"
      >
        Не удалось загрузить заказ
      </p>
      <template v-else-if="data">
        <p>Склад: {{ data.store }}</p>
        <UForm
          :state
          class="max-w-sm space-y-4"
          novalidate
          @submit="save"
        >
          <UFormField
            label="Клиент"
            name="client"
          >
            <UInput
              v-model="state.client"
              class="w-full"
            />
          </UFormField>
          <UButton
            type="submit"
            label="Сохранить"
            :loading="isBusy"
          />
          <p role="alert">{{ problem }}</p>
        </UForm>
      </template>
    </template>
  </UDashboardPanel>
</template>
