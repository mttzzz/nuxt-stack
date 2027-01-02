<script setup lang="ts">
/* A form of thirty fields and a long text, to type in. */
const state = reactive<Record<string, string>>({
  ...Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`field${index}`, ''])),
  text: 'Слово '.repeat(8500),
})
</script>

<template>
  <UForm
    :state="state"
    @submit="() => {}"
  >
    <UFormField
      v-for="index in 30"
      :key="index"
      :name="`field${index - 1}`"
      :label="`Поле ${index}`"
      ><UInput v-model="state[`field${index - 1}`]"
    /></UFormField>
    <UFormField
      name="text"
      label="Текст"
      ><UTextarea v-model="state.text"
    /></UFormField>
  </UForm>
</template>
