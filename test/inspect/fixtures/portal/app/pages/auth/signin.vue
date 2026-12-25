<script setup lang="ts">
definePageMeta({ layout: false })
const state = reactive({ email: '' })
const problem = ref('')
const isBusy = ref(false)

async function signIn() {
  if (isBusy.value) return
  isBusy.value = true
  problem.value = ''
  try {
    await $fetch('/api/auth/sign-in', { method: 'POST', body: state })
    location.assign('/')
  } catch {
    problem.value = 'Не удалось войти, попробуйте ещё раз'
  }
  isBusy.value = false
}
</script>

<template>
  <main class="mx-auto max-w-sm p-6">
    <h1 class="text-xl font-semibold">Вход</h1>
    <UForm
      :state
      class="mt-4 space-y-4"
      novalidate
      @submit="signIn"
    >
      <UFormField
        label="Почта"
        name="email"
      >
        <UInput
          v-model="state.email"
          type="email"
          class="w-full"
        />
      </UFormField>
      <UButton
        type="submit"
        label="Войти"
        :loading="isBusy"
      />
      <p role="alert">{{ problem }}</p>
    </UForm>
  </main>
</template>
