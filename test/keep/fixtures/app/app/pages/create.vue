<script setup lang="ts">
/* `useEditForm` that creates: there is no record. `?bare`: no `UForm` around the fields. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'

import { UForm } from '#components'

const form = useEditForm({
  record: () => undefined as Client | undefined,
  fields: () => ({ name: '', note: '' }),
})
const save = () => writeClient({ ...form.state })
</script>

<template>
  <main class="mx-auto max-w-lg p-4">
    <component
      :is="'bare' in $route.query ? 'div' : UForm"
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
        @click="'bare' in $route.query && save()"
      />
    </component>
  </main>
</template>
