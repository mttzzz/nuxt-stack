<script setup lang="ts">
/* Windows: of a project over its rows, and one of `useEditForm` with `open`. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'

const ORDERS = [
  { id: 1, title: 'Заказ 1' },
  { id: 2, title: 'Заказ 2' },
]
const opened = reactive<Record<number, boolean>>({})
const row = shallowRef<Client>()
onMounted(async () => (row.value = await readClient()))
const isOpen = ref(false)
const form = useEditForm({
  record: () => row.value,
  fields: (client) => ({ name: client?.name ?? '', note: client?.note ?? '' }),
  open: isOpen,
})
async function save(): Promise<void> {
  await form.save(async (changes) => (row.value = await writeClient(changes)))
  isOpen.value = false
}
</script>

<template>
  <main class="p-4">
    <div
      v-for="order in ORDERS"
      :key="order.id"
    >
      {{ order.title }}
      <UButton
        :label="`Комментарий ${order.id}`"
        @click="opened[order.id] = true"
      />
      <CommentWindow
        v-model:open="opened[order.id]"
        :order="order"
      />
    </div>
    <UButton
      label="Изменить клиента"
      :disabled="!row"
      @click="isOpen = true"
    />
    <UModal
      v-model:open="isOpen"
      title="Клиент"
    >
      <template #body>
        <UForm
          :state="form.state"
          class="space-y-4"
          @submit="save"
        >
          <UFormField
            label="Имя"
            name="name"
            ><UInput
              v-model="form.state.name"
              class="w-full"
          /></UFormField>
          <UFormField
            label="Заметка"
            name="note"
            ><UTextarea
              v-model="form.state.note"
              class="w-full"
          /></UFormField>
          <UButton
            type="submit"
            label="Сохранить"
          />
        </UForm>
      </template>
    </UModal>
  </main>
</template>
