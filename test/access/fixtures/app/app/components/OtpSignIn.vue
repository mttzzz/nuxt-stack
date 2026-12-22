<script setup lang="ts">
/* Форма входа по коду из README, на голой разметке: Nuxt UI в зависимостях пакета нет. */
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
/* Переход с задержкой, как у формы с прощальной анимацией: тест включает меткой. */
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

/* У `UPinInput` ячейки свои; одному полю их склеивают. */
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
