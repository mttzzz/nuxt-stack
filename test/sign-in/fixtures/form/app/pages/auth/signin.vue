<script setup lang="ts">
import type { AuthAnswer, AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ access: 'public' })

const devLogins = import.meta.dev ? ['dev@example.com'] : []
const { own, bare } = useRoute().query

/* Responds like the Better Auth client; the test substitutes the server itself. */
async function call(path: string, body: object, { onError }: AuthFetchOptions): Promise<AuthAnswer> {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) })
  const answer = await response.json()
  if (response.ok) return { data: answer, error: null }
  onError({ response })
  return { data: null, error: { status: response.status, ...answer } }
}
const send = (email: string, options: AuthFetchOptions) => call('/api/send', { email }, options)
const verify = (email: string, code: string, options: AuthFetchOptions) => call('/api/verify', { email, code }, options)
const leave = () => {
  document.title = 'ушли сами'
}
</script>

<template>
  <SignInForm
    v-if="own"
    title="Моя"
    hint="Код придёт в чат"
    code-hint=""
    placeholder="you@company.com"
    :gradient="['rgb(255, 0, 0)', 'rgb(0, 0, 255)']"
    :sent-text="(email) => `Код для ${email} — в чате`"
    :notice="{ text: 'Сессия закончилась', color: 'warning' }"
    :describe="({ code }) => (code === 'INVALID_OTP' ? 'Свои слова' : undefined)"
    :leave="leave"
    :send="send"
    :verify="verify"
  >
    <template #backdrop><i data-testid="backdrop" /></template>
    <template #logo><b data-testid="logo">Логотип</b></template>
    <template #footer><footer>Подвал</footer></template>
  </SignInForm>
  <SignInForm
    v-else
    :title="bare ? 'very-long-name.example.com' : 'my-app.example'"
    :dev-logins="devLogins"
    :send="send"
    :verify="verify"
  />
</template>
