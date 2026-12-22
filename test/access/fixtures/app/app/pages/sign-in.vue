<script setup lang="ts">
import { authClient } from '~/utils/auth-client'

const email = ref('')
async function submit() {
  await authClient.signIn.email({ email: email.value, password: 'password' })
  await navigateTo('/')
}
</script>

<template>
  <form @submit.prevent="submit">
    <h1>Вход</h1>
    <input v-model="email" />
    <button>войти</button>
  </form>
</template>
