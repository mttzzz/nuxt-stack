<script setup lang="ts">
/* `useEditForm` that creates: there is no record. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'

const form = useEditForm({
  record: () => undefined as Client | undefined,
  fields: () => ({ name: '', note: '' }),
})
const save = () => writeClient({ ...form.state })
</script>

<template>
  <main class="mx-auto max-w-lg p-4">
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
      <UButton
        type="submit"
        label="Создать"
      />
    </UForm>
  </main>
</template>
