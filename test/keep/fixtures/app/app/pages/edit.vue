<script setup lang="ts">
/* `useEditForm` on a page. `?auto`: it saves by itself on a change, after so many ms. `?bare`: no `UForm` around the fields. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'
import EditDispute from '@mttzzz/nuxt-stack/forms/dispute'

import { UForm } from '#components'

const { query } = useRoute()
const row = shallowRef<Client>()
const form = useEditForm({
  record: () => row.value,
  fields: (client) => ({
    name: client?.name ?? '',
    phone: client?.phone ?? '',
    owner: client?.owner,
    price: client?.price,
    salary: client?.salary ?? '',
    apiKey: client?.apiKey ?? '',
    note: client?.note ?? '',
  }),
  refresh: readClient,
  keep: { never: ['salary'] },
})
const said = ref('')
async function save(): Promise<void> {
  said.value = await form
    .save(async (changes) => (row.value = await writeClient(changes)))
    .then(
      () => 'Сохранено',
      (error: Error) => error.message,
    )
}
if ('auto' in query) {
  watch(
    () => form.isChanged.value,
    (isChanged) => isChanged && setTimeout(save, Number(query.auto || 0)),
  )
}
onMounted(async () => {
  row.value = await readClient()
})
Object.assign(window, {
  isKept: () => form.kept.isKept(),
  saveIt: () => save().then(() => said.value),
})
if ('ask' in query) {
  window.addEventListener('beforeunload', (event) => {
    if (form.isChanged.value && !form.kept.isKept()) event.preventDefault()
  })
}
</script>

<template>
  <main class="mx-auto max-w-lg p-4">
    <component
      :is="'bare' in query ? 'div' : UForm"
      :state="form.state"
      class="flex flex-col gap-4"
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
        label="Телефон"
        name="phone"
      >
        <UInput
          v-model="form.state.phone"
          class="w-full"
        />
        <EditDispute
          :form="form"
          name="phone"
          text
        />
      </UFormField>
      <UFormField
        label="Ответственный"
        name="owner"
        ><USelect
          v-model="form.state.owner"
          :items="PEOPLE"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Цена"
        name="price"
        ><UInputNumber
          v-model="form.state.price"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Оклад"
        name="salary"
        ><UInput
          v-model="form.state.salary"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Доступ к сервису"
        name="apiKey"
        ><UInput
          v-model="form.state.apiKey"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Заметка"
        name="note"
        ><UTextarea
          v-model="form.state.note"
          class="w-full"
      /></UFormField>
      <div>
        <UButton
          type="submit"
          label="Сохранить"
          @click="'bare' in query && save()"
        />
        <UButton
          label="Сбросить"
          variant="ghost"
          @click="form.reset()"
        />
      </div>
      <output>{{ said }}</output>
    </component>
  </main>
</template>
