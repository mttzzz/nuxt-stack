<script setup lang="ts">
/* The code sign-in form from the README, on bare markup: Nuxt UI is not among the package's dependencies. */
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'
import { useOtpSignIn } from '@mttzzz/nuxt-stack/sign-in'

import { authClient } from '~/utils/auth-client'

let openTarget: () => Promise<void>
const { step, email, code, busy, cooldown, error, isCodeRejected, submitEmail, submitCode, resend, back } =
  useOtpSignIn({
    send: (address, fetchOptions) =>
      authClient.emailOtp.sendVerificationOtp({ email: address, type: 'sign-in' }, fetchOptions),
    verify: (address, otp, fetchOptions) => authClient.signIn.emailOtp({ email: address, otp }, fetchOptions),
    onSignedIn: () => openTarget(),
  })
/* Delayed navigation, as in a form with a farewell animation: the test turns it on with a flag. */
async function leaveLater(...target: Parameters<typeof navigateTo>) {
  if (localStorage.getItem('slowLeave')) {
    Object.assign(window, { isLeaving: true })
    await new Promise((resolve) => {
      setTimeout(resolve, 600)
    })
  }
  return navigateTo(...target)
}
openTarget = useSignInReturn({ route: useRoute(), navigate: leaveLater, busy })

/* `UPinInput` has its own cells; for a single field they are glued together. */
const digits = computed({
  get: () => code.value.join(''),
  set: (value: string) => {
    code.value = value.split('')
  },
})
</script>

<template>
  <h1>Вход</h1>
  <form
    v-if="step === 'email'"
    @submit.prevent="submitEmail"
  >
    <input
      v-model="email"
      aria-label="адрес"
    />
    <button :disabled="busy">получить код</button>
  </form>
  <form
    v-else
    @submit.prevent="submitCode"
  >
    <input
      v-model="digits"
      aria-label="код"
      :aria-invalid="isCodeRejected"
    />
    <button :disabled="busy || digits.length < 6">войти</button>
    <button
      type="button"
      :disabled="busy"
      @click="back"
    >
      другой адрес
    </button>
    <button
      type="button"
      :disabled="busy || cooldown > 0"
      @click="resend"
    >
      ещё раз
    </button>
  </form>
  <p role="alert">{{ error }}</p>
</template>
