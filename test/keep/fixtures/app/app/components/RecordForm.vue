<script setup lang="ts">
/* A plain form that says nowhere whose it is: only the address knows. */
const { lines = 1 } = defineProps<{ lines?: number }>()
const state = reactive({ title: '', note: '', fields: Array.from({ length: lines }, () => ({ text: '' })) })
const send = () => writeClient({ name: state.title })
</script>

<template>
  <UForm
    :state="state"
    class="space-y-4"
    @submit="send"
  >
    <UFormField label="Заголовок"><UInput v-model="state.title" /></UFormField>
    <UFormField label="Примечание"><UInput v-model="state.note" /></UFormField>
    <UFormField
      v-for="(field, index) in state.fields"
      :key="index"
      :label="`Поле ${index + 1}`"
      ><UInput v-model="field.text"
    /></UFormField>
    <UButton
      type="submit"
      label="Отправить"
    />
  </UForm>
</template>
