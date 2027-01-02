<script setup lang="ts">
/* A long form in the box of a panel. `?page`: the page itself scrolls. `?window`: in a window that the address opens. `?edit`: over a record. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'

const { query } = useRoute()
const row = shallowRef<Client>()
onMounted(async () => (row.value = await readClient()))
const form = useEditForm({
  record: () => row.value,
  fields: (client) => ({ name: client?.name ?? '', note: client?.note ?? '' }),
})
</script>

<template>
  <main
    v-if="'page' in query"
    class="p-4"
  >
    <RecordForm :lines="20" />
  </main>
  <UModal
    v-else-if="'window' in query"
    :open="true"
    title="Длинное окно"
  >
    <template #body><RecordForm :lines="20" /></template>
  </UModal>
  <UDashboardGroup v-else>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Длинная форма" /></template>
      <template #body>
        <UForm
          v-if="'edit' in query"
          :state="form.state"
          class="space-y-4"
          @submit="() => {}"
        >
          <UFormField label="Имя"><UInput v-model="form.state.name" /></UFormField>
          <p
            v-for="line in 30"
            :key="line"
            class="h-10"
          >
            Строка {{ line }}
          </p>
          <UFormField label="Заметка"><UInput v-model="form.state.note" /></UFormField>
        </UForm>
        <RecordForm
          v-else
          :lines="20"
        />
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
