<script setup lang="ts">
import { useEditForm } from '@mttzzz/nuxt-stack/forms'
import EditDispute from '@mttzzz/nuxt-stack/forms/dispute'

const PEOPLE = [
  { label: 'Анна', value: 1 },
  { label: 'Борис', value: 2 },
  { label: 'Вера', value: 3 },
]
const row = shallowRef({ id: 1, phone: '100', owner: 1, note: '', about: '', updatedAt: '2026-01-01T00:00:01Z' })
type Row = typeof row.value

const form = useEditForm({
  record: () => row.value,
  fields: (item) => ({
    phone: item?.phone ?? '',
    owner: item?.owner ?? 1,
    note: item?.note ?? '',
    about: item?.about ?? '',
  }),
})
const said = ref('')
async function save(): Promise<void> {
  said.value = await form
    .save(async (changes) => {
      row.value = { ...row.value, ...changes, updatedAt: '2026-01-01T00:00:59Z' } as Row
      return row.value
    })
    .then(
      () => 'Сохранено',
      (error: Error) => error.message,
    )
}
let second = 1
Object.assign(globalThis, {
  colleague(changes: Partial<Row>) {
    second += 1
    row.value = { ...row.value, ...changes, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString() }
  },
})
</script>

<template>
  <UApp>
    <main style="padding: 1rem">
      <UFormField label="Телефон">
        <UInput v-model="form.state.phone" />
        <EditDispute
          :form="form"
          name="phone"
          text
        />
      </UFormField>
      <UFormField label="Ответственный">
        <USelect
          v-model="form.state.owner"
          :items="PEOPLE"
        />
        <EditDispute
          :form="form"
          name="owner"
          :text="(id) => PEOPLE.find(({ value }) => value === id)?.label ?? ''"
        />
      </UFormField>
      <UFormField label="Заметка">
        <UTextarea v-model="form.state.note" />
        <EditDispute
          :form="form"
          name="note"
          text
        />
      </UFormField>
      <UFormField label="Описание">
        <UTextarea v-model="form.state.about" />
        <EditDispute
          :form="form"
          name="about"
        />
      </UFormField>
      <div style="height: 200vh" />
      <UButton
        label="Сохранить"
        @click="save"
      />
      <output>{{ said }}</output>
    </main>
  </UApp>
</template>
