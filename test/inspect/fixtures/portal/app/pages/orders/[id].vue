<script setup lang="ts">
import { CalendarDate } from '@internationalized/date'
import { useQuery } from '@tanstack/vue-query'

/* Breakage: a forgotten field is shown as `undefined`. The form is done right, and the package's banner reports the read failure. */
const { id } = useRoute('orders-id').params
const { data } = useQuery({
  queryKey: ['orders', id],
  queryFn: () => $fetch<{ client: string; store: string }>(`/api/orders/${id}`),
})
const state = reactive({ client: '', sum: 1250.5, store: 'Минск' })
/* Until the year is fully typed, the input is kept only in the field. */
const saved = ref(new CalendarDate(2026, 12, 14))
const day = shallowRef(saved.value)
watch(day, (value) => {
  if (value.year > 1900) saved.value = value
})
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
      <template v-if="data">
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
          <UFormField
            label="Сумма"
            name="sum"
          >
            <UInputNumber
              v-model="state.sum"
              :step="0.01"
              :format-options="{ minimumFractionDigits: 2 }"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Склад"
            name="store"
          >
            <USelect
              v-model="state.store"
              :items="['Минск', 'Гродно', 'Брест']"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Доставка"
            name="day"
          >
            <UInputDate
              v-model="day"
              @blur="day = saved"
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
