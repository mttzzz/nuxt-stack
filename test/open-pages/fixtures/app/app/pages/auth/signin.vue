<script setup lang="ts">
import type { AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ layout: false, access: 'public' })
useHead({ title: 'Вход' })

/* Параметры читаются один раз: чего нет в HTML с сервера, того не будет и на экране. */
const { query } = useRoute()
const notice = query.sig ? { text: 'Приложение просит доступ' } : undefined

/* Рождается на сервере: браузер обязан взять его из данных страницы, а не придумать своё. */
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
