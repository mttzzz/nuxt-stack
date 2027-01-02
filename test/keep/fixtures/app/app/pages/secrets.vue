<script setup lang="ts">
/* What never gets into the storage, a kind per field. The name of a field is its kind. */
const state = reactive({
  plain: '',
  first: '',
  second: '',
  third: '',
  fourth: '',
  fifth: '',
  sixth: '',
  seventh: '',
  eighth: '',
  webhookSecret: '',
  settings: { service: { accessToken: '' } },
  maxTokens: undefined as number | undefined,
  salary: '',
  grade: undefined as string | undefined,
  allowed: '',
})
const isShown = ref(false)
</script>

<template>
  <main class="p-4">
    <UForm
      :state="state"
      class="space-y-2"
      @submit="() => {}"
    >
      <UInput
        v-model="state.plain"
        aria-label="Обычное"
      />
      <UInput
        v-model="state.first"
        :type="isShown ? 'text' : 'password'"
        aria-label="Вход"
      />
      <UButton
        label="Показать"
        @click="isShown = true"
      />
      <UInput
        v-model="state.second"
        autocomplete="one-time-code"
        aria-label="Из письма"
      />
      <UInput
        v-model="state.third"
        autocomplete="cc-number"
        aria-label="Карта"
      />
      <UFormField
        label="Ключ сервиса"
        name="fourth"
        ><UInput v-model="state.fourth"
      /></UFormField>
      <UInput
        v-model="state.fifth"
        placeholder="Токен бота"
      />
      <UInput
        v-model="state.sixth"
        aria-label="Код из приложения"
      />
      <UInput
        v-model="state.seventh"
        aria-label="API key"
      />
      <UInput
        v-model="state.eighth"
        aria-label="Строка подключения"
      />
      <UInput
        v-model="state.webhookSecret"
        aria-label="Подпись"
      />
      <UInput
        v-model="state.settings.service.accessToken"
        aria-label="Доступ"
      />
      <UInputNumber
        v-model="state.maxTokens"
        aria-label="Максимум токенов"
      />
      <UFormField
        label="Оклад"
        name="salary"
        data-kept="never"
        ><UInput v-model="state.salary"
      /></UFormField>
      <UFormField
        label="Разряд"
        name="grade"
        data-kept="never"
        ><USelect
          v-model="state.grade"
          :items="['Первый', 'Второй']"
      /></UFormField>
      <UFormField
        label="Код товара"
        name="allowed"
        data-kept="always"
        ><UInput v-model="state.allowed"
      /></UFormField>
    </UForm>
  </main>
</template>
