<script setup lang="ts">
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'

import { authClient } from '~/utils/auth'

definePageMeta({ layout: 'plain' })

const email = ref('')
const password = ref('')
const busy = ref(false)
const leave = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })

async function enter(): Promise<void> {
  busy.value = true
  const { error } = await authClient.signIn.email({ email: email.value, password: password.value })
  if (!error) await leave()
  busy.value = false
}
</script>

<template>
  <form
    class="flex flex-col gap-3"
    @submit.prevent="enter"
  >
    <UInput
      v-model="email"
      aria-label="Почта"
      autocomplete="username"
    />
    <UInput
      v-model="password"
      type="password"
      aria-label="Пароль"
      autocomplete="current-password"
    />
    <UButton
      type="submit"
      label="Войти"
    />
  </form>
</template>
