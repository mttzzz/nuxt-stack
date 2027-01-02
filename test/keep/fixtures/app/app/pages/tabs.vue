<script setup lang="ts">
/* Fields that leave the page with their tab while the form still holds them. */
import { useKept } from '@mttzzz/nuxt-stack/keep'

const tab = ref('access')
const state = reactive({ title: '', first: '', second: '', third: '', salary: '' })
const wizard = reactive({ title: '', first: '' })
useKept('wizard', wizard)
/* A project may put another object there. */
const other = ref<{ text?: string }>({})
</script>

<template>
  <main class="space-y-4 p-4">
    <UTabs
      v-model="tab"
      :content="false"
      :items="[
        { label: 'Доступ', value: 'access' },
        { label: 'Прочее', value: 'rest' },
      ]"
    />
    <UForm
      :state="state"
      class="space-y-2"
      @submit="() => {}"
    >
      <UInput
        v-model="state.title"
        aria-label="Название"
      />
      <template v-if="tab === 'access'">
        <UInput
          v-model="state.first"
          type="password"
          aria-label="Вход"
        />
        <UInput
          v-model="state.second"
          autocomplete="cc-number"
          aria-label="Карта"
        />
        <UInput
          v-model="state.third"
          aria-label="Токен"
        />
        <UFormField
          label="Оклад"
          name="salary"
          data-kept="never"
          ><UInput v-model="state.salary"
        /></UFormField>
      </template>
    </UForm>
    <UInput
      v-model="wizard.title"
      aria-label="Мастер"
    />
    <UInput
      v-if="tab === 'access'"
      v-model="wizard.first"
      aria-label="Ключ мастера"
    />
    <UForm
      :state="other"
      name="other"
      @submit="() => {}"
      ><UTextarea
        v-model="other.text"
        aria-label="Другое"
    /></UForm>
    <UButton
      label="Заменить"
      @click="other = { text: 'новое' }"
    />
  </main>
</template>
