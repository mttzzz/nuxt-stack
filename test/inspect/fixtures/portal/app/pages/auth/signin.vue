<script setup lang="ts">
import type { AuthAnswer, AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ layout: false })

/* Responds like the Better Auth client. */
async function call(step: string, body: object, { onError }: AuthFetchOptions): Promise<AuthAnswer> {
  const response = await fetch(`/api/auth/${step}`, { method: 'POST', body: JSON.stringify(body) })
  const answer = await response.json()
  if (response.ok) return { data: answer, error: null }
  onError({ response })
  return { data: null, error: { status: response.status, ...answer } }
}
const send = (email: string, options: AuthFetchOptions) => call('send-code', { email }, options)
const verify = (email: string, code: string, options: AuthFetchOptions) => call('sign-in', { email, code }, options)
</script>

<template>
  <SignInForm
    title="my-app.example"
    :send
    :verify
  />
</template>
