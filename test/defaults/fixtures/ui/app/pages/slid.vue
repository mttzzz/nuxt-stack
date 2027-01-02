<script setup lang="ts">
/* A form whose button slides when the line of an error comes or goes. */
const state = reactive({ name: '', mail: '' })
const sent = ref(0)
const others = ref(0)
const validate = () =>
  (['name', 'mail'] as const).flatMap((name) => (state[name] === '' ? [{ name, message: 'Заполните поле' }] : []))
</script>

<template>
  <UForm
    :state="state"
    :validate="validate"
    class="w-80 p-8"
    @submit="sent++"
  >
    <UFormField
      name="name"
      label="Имя"
    >
      <UInput v-model="state.name" />
    </UFormField>
    <UFormField
      name="mail"
      label="Почта"
    >
      <UInput v-model="state.mail" />
    </UFormField>
    <UButton
      type="submit"
      label="Создать"
    />
    <UButton
      label="Другая"
      class="block"
      @click="others++"
    />
    <p data-testid="counts">{{ sent }} {{ others }}</p>
  </UForm>
</template>
