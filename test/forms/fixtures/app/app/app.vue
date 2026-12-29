<script setup lang="ts">
import { useEditForm } from '@mttzzz/nuxt-stack/forms'
import EditDispute from '@mttzzz/nuxt-stack/forms/dispute'

const PEOPLE = [
  { label: 'Анна', value: 1 },
  { label: 'Борис', value: 2 },
  { label: 'Вера', value: 3 },
]
const row = shallowRef({
  id: 1,
  phone: '100',
  owner: 1,
  note: '',
  about: '',
  price: 100,
  discount: undefined as number | undefined,
  updatedAt: '2026-01-01T00:00:01Z',
})
type Row = typeof row.value

const form = useEditForm({
  record: () => row.value,
  fields: (item) => ({
    phone: item?.phone ?? '',
    owner: item?.owner ?? 1,
    note: item?.note ?? '',
    about: item?.about ?? '',
    price: item?.price,
    discount: item?.discount,
  }),
})
const said = ref('')
/* What the answer to a save carries of others; `wait` holds it back. */
const answer = Promise.withResolvers<Partial<Row>>()
answer.resolve({})
async function save(): Promise<void> {
  said.value = await form
    .save(async (changes) => {
      const others = await answer.promise
      row.value = { ...row.value, ...changes, ...others, updatedAt: '2026-01-01T00:00:59Z' } as Row
      return row.value
    })
    .then(
      () => 'Сохранено',
      (error: Error) => error.message,
    )
}
let second = 1
Object.assign(globalThis, {
  wait() {
    Object.assign(answer, Promise.withResolvers<Partial<Row>>())
  },
  answer: (others: Partial<Row>) => answer.resolve(others),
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
      <UFormField label="Цена">
        <UInputNumber v-model="form.state.price" />
        <EditDispute
          :form="form"
          name="price"
          text
        />
      </UFormField>
      <UFormField label="Скидка">
        <UInputNumber v-model="form.state.discount" />
        <EditDispute
          :form="form"
          name="discount"
          text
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
