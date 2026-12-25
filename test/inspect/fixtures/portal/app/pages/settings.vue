<script setup lang="ts">
import { createFailureText } from '@mttzzz/nuxt-stack/errors'
import { useQuery } from '@tanstack/vue-query'

/* Defects: the modal is silent about a failed write, and the page is open to a manager although the settings are not served to them. */
const failureText = createFailureText()
const { data, error } = useQuery({
  queryKey: ['settings'],
  queryFn: () => $fetch<{ city: string }>('/api/settings'),
})
const isOpen = ref(false)
const zone = ref('Центр')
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
        v-if="error && !data"
        role="alert"
      >
        {{ failureText(error, { fallback: 'Не удалось загрузить настройки' }) }}
      </p>
      <p v-else-if="data">Город: {{ data.city }}</p>
      <!-- The list of a real select over the button below it: covered for a good reason. The active tab is light text on a pill behind it. -->
      <USelectMenu
        v-model="zone"
        :items="['Центр', 'Юг', 'Север']"
        class="w-full"
      />
      <UButton label="Показать на карте" />
      <UTabs
        :items="[{ label: 'Адрес' }, { label: 'Часы' }]"
        :content="false"
        :ui="{ trigger: 'data-[state=inactive]:text-default' }"
      />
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
