<script setup lang="ts">
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'

import { authClient } from '~/utils/auth-client'

const email = ref('')
const busy = ref(false)
const openTarget = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })

async function submit() {
  busy.value = true
  const { error } = await authClient.signIn.email({ email: email.value, password: 'password' })
  if (!error) await openTarget()
  busy.value = false
}
</script>

<template>
  <form @submit.prevent="submit">
    <h1>Вход</h1>
    <input v-model="email" />
    <button>войти</button>
  </form>
</template>
