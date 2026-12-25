<script setup lang="ts">
import type { AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ layout: false, access: 'public' })
useHead({ title: 'Вход' })

/* The parameters are read once: what is not in the server HTML will not be on screen either. */
const { query } = useRoute()
const notice = query.sig ? { text: 'Приложение просит доступ' } : undefined

/* Born on the server: the browser must take it from the page data, not make up its own. */
const hint = useState('hint', () => `Запрос ${Math.random()}`)

const send = (email: string, options: AuthFetchOptions) =>
  authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' }, options)
const verify = (email: string, otp: string, options: AuthFetchOptions) =>
  authClient.signIn.emailOtp({ email, otp }, options)
</script>

<template>
  <SignInForm
    title="my-app"
    :notice="notice"
    :hint="hint"
    :send="send"
    :verify="verify"
  />
</template>
