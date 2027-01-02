<script setup lang="ts">
/* One window for every row, which says nowhere whose it is; two forms of one component; a form that is given another record. */
const ROWS = [
  { id: 'a', name: 'Почта А', from: 'a@example.com', priority: 1 },
  { id: 'b', name: 'Почта Б', from: 'b@example.com', priority: 1 },
]
const isOpen = ref(false)
const state = reactive({ name: '', from: '', priority: 0 })
function edit({ name, from, priority }: (typeof ROWS)[number]): void {
  Object.assign(state, { name, from, priority })
  isOpen.value = true
}
const kind = ref('first')
const clientId = ref(1)
</script>

<template>
  <main class="space-y-4 p-4">
    <UButton
      v-for="row in ROWS"
      :key="row.id"
      :label="`Изменить ${row.name}`"
      @click="edit(row)"
    />
    <UModal
      v-model:open="isOpen"
      title="Редактировать провайдера"
    >
      <template #body>
        <UForm
          :state="state"
          @submit="() => {}"
        >
          <UInput
            v-model="state.name"
            aria-label="Название"
          />
          <UInput
            v-model="state.from"
            aria-label="Отправитель"
          />
        </UForm>
      </template>
    </UModal>
    <UButton
      label="Другой вид"
      @click="kind = 'second'"
    />
    <TwoForms :kind="kind" />
    <ClientForm :client-id="clientId" />
    <UButton
      label="Клиент 2"
      @click="clientId = 2"
    />
    <UButton
      label="Клиент 1"
      @click="clientId = 1"
    />
  </main>
</template>
