<script setup lang="ts">
import type { AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ access: 'public' })

const send = (email: string, options: AuthFetchOptions) =>
  authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' }, options)
const verify = (email: string, otp: string, options: AuthFetchOptions) =>
  authClient.signIn.emailOtp({ email, otp }, options)
</script>

<template>
  <SignInForm
    title="my-app.example.com"
    :send="send"
    :verify="verify"
  />
</template>
