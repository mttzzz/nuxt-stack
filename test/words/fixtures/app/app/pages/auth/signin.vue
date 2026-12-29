<script setup lang="ts">
import type { AuthAnswer, AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ access: 'public' })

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
</script>

<template>
  <SignInForm
    title="my-app.example"
    :send="send"
    :verify="verify"
  />
</template>
