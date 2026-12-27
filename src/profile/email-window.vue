<script setup lang="ts">
/* A NEW ADDRESS FOR SIGNING IN: the address, then six digits from the letter sent there. The present address works until the code is
   entered. */

import { computed, onBeforeUnmount, shallowRef, useId, watch } from 'vue'

import { UFormField, UInput, UModal, UPinInput } from '#components'

import ProfileButton from './button.vue'
import type { TextRow } from './types.ts'
import { useWrite } from './use-write.ts'

const { row } = defineProps<{ row: TextRow }>()
const open = defineModel<boolean>('open', { required: true })

/* A letter takes a while: a second one asked for at once only confuses. */
const PAUSE_MS = 30_000

/* The buttons stand in the window's foot, outside the form they send. */
const formId = useId()
const step = shallowRef<'address' | 'code'>('address')
const address = shallowRef('')
const code = shallowRef<number[]>([])
const problem = shallowRef<string>()
const {
  run: ask,
  failure: sendFailure,
  isRunning: isSending,
  forget: forgetSend,
} = useWrite(undefined, 'Не получилось отправить код')
/* What was sent from a window since closed moves nothing in the one opened after it. */
let session = 0
const {
  run: confirm,
  failure: checkFailure,
  isRunning: isChecking,
  forget: forgetCheck,
} = useWrite(
  () => row,
  'Не получилось подтвердить адрес',
  () => (open.value ? session : undefined),
)

const wait = shallowRef(0)
let countdown: ReturnType<typeof setInterval> | undefined
function pause(): void {
  const until = Date.now() + PAUSE_MS
  const tick = () => {
    wait.value = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    if (wait.value === 0) clearInterval(countdown)
  }
  clearInterval(countdown)
  countdown = setInterval(tick, 1000)
  tick()
}
onBeforeUnmount(() => clearInterval(countdown))

watch(
  open,
  (isOpen) => {
    if (!isOpen) return
    session += 1
    step.value = 'address'
    address.value = ''
    code.value = []
    problem.value = undefined
    forgetSend()
    forgetCheck()
  },
  { immediate: true },
)

/* `true`: the letter has gone, and the window it was asked from still stands. */
async function send(): Promise<boolean> {
  const mine = session
  const isSent = await ask(async () => {
    await row.confirm?.send(address.value)
  })
  return isSent && mine === session
}
async function submitAddress(): Promise<void> {
  const typed = address.value.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(typed)) problem.value = 'Проверьте адрес: в нём нужны @ и точка'
  else if (typed.toLowerCase() === row.value.toLowerCase()) problem.value = 'Это ваш нынешний адрес'
  else {
    problem.value = undefined
    address.value = typed
    if (!(await send())) return
    code.value = []
    forgetCheck()
    step.value = 'code'
    pause()
  }
}
async function again(): Promise<void> {
  if (wait.value > 0 || !(await send())) return
  code.value = []
  forgetCheck()
  pause()
}
const digits = computed(() => code.value.join(''))
async function submitCode(): Promise<void> {
  if (digits.value.length < 6) return
  const mine = session
  const isChanged = await confirm(async () => {
    await row.confirm?.check(address.value, digits.value)
  })
  if (isChanged && mine === session) open.value = false
}

const FIELD = 'max-sm:min-h-10 max-sm:text-base pointer-coarse:min-h-10 pointer-coarse:text-base'
</script>

<template>
  <UModal
    v-model:open="open"
    :title="step === 'address' ? 'Новая почта' : 'Код из письма'"
    :description="step === 'address' ? 'На неё будет приходить код для входа' : `Отправили шесть цифр на ${address}`"
    :close="{ 'aria-label': 'Закрыть' }"
    :ui="{
      content: 'sm:max-w-md',
      description: 'wrap-anywhere',
      footer: 'flex-wrap gap-2',
      close: 'max-sm:size-10 pointer-coarse:size-10',
    }"
  >
    <template #body>
      <form
        v-if="step === 'address'"
        :id="formId"
        class="flex flex-col gap-3"
        novalidate
        @submit.prevent="submitAddress"
      >
        <UFormField
          label="Новый адрес"
          :error="problem ?? sendFailure"
        >
          <UInput
            v-model="address"
            type="email"
            autocomplete="email"
            autocapitalize="none"
            spellcheck="false"
            autofocus
            placeholder="name@example.com"
            size="lg"
            class="w-full"
            :ui="{ base: FIELD }"
          />
        </UFormField>
        <p class="text-sm text-pretty wrap-anywhere text-muted">
          Сейчас: {{ row.value }}. Он работает, пока вы не введёте код.
        </p>
      </form>
      <form
        v-else
        :id="formId"
        class="flex flex-col items-start gap-3"
        novalidate
        @submit.prevent="submitCode"
      >
        <fieldset class="m-0 min-w-0 border-0 p-0">
          <legend class="sr-only">Код из письма</legend>
          <UPinInput
            v-model="code"
            :length="6"
            otp
            type="number"
            autofocus
            size="xl"
            @complete="submitCode"
          />
        </fieldset>
        <p
          v-if="checkFailure ?? sendFailure"
          class="text-sm text-error"
          role="alert"
        >
          {{ checkFailure ?? sendFailure }}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <ProfileButton
            size="sm"
            color="neutral"
            variant="outline"
            :label="wait > 0 ? `Отправить ещё раз через ${wait} с` : 'Отправить ещё раз'"
            :disabled="wait > 0"
            :is-busy="isSending"
            @click="again"
          />
          <ProfileButton
            size="sm"
            color="neutral"
            variant="ghost"
            label="Другой адрес"
            @click="step = 'address'"
          />
        </div>
        <p class="text-sm text-muted">Письма нет? Посмотрите в папке «Спам».</p>
      </form>
    </template>
    <template #footer>
      <ProfileButton
        v-if="step === 'address'"
        type="submit"
        :form="formId"
        label="Получить код"
        :disabled="address.trim() === ''"
        :is-busy="isSending"
      />
      <ProfileButton
        v-else
        type="submit"
        :form="formId"
        label="Подтвердить"
        :disabled="digits.length < 6"
        :is-busy="isChecking"
      />
      <ProfileButton
        color="neutral"
        variant="ghost"
        label="Отмена"
        @click="open = false"
      />
    </template>
  </UModal>
</template>
