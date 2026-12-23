<script setup lang="ts">
/* СТРАНИЦА ВХОДА ПО КОДУ на Nuxt UI: два шага, отказы, повтор письма и возврат туда, куда человек шёл. Цвета, шрифт и скругления — темы
   проекта; логотип, фон и слова — пропсы и слоты. Свои стили — обычный CSS: Tailwind проекта классов пакета не читает, а значок из
   пакета не попал бы в набор иконок сборки. */

import { navigateTo, useRoute } from 'nuxt/app'
import { computed, ref, useTemplateRef, watch } from 'vue'

import { UAlert, UButton, UFormField, UInput, UPinInput, USeparator } from '#components'

import { useSignInReturn } from '../access/client/index.ts'
import { type AuthAnswer, type AuthFailure, type AuthFetchOptions, type SignInStep, useOtpSignIn } from './index.ts'

/* Что значит каждый проп — в form.d.vue.ts. */
const {
  title = '',
  gradient,
  notice,
  hint = '',
  placeholder = 'you@example.com',
  sentText = (email: string) => `Код отправлен на ${email}`,
  codeHint = 'Нет письма? Проверьте папку «Спам»',
  devLogins = [],
  send,
  verify,
  describe,
  leave,
} = defineProps<{
  title?: string
  gradient?: readonly [string, string] | undefined
  notice?: { text: string; color?: 'info' | 'warning'; icon?: string } | undefined
  hint?: string
  placeholder?: string
  sentText?: (email: string) => string
  codeHint?: string
  devLogins?: readonly string[]
  send: (email: string, options: AuthFetchOptions) => PromiseLike<AuthAnswer>
  verify: (email: string, code: string, options: AuthFetchOptions) => PromiseLike<AuthAnswer>
  describe?: ((failure: AuthFailure, step: SignInStep) => string | undefined) | undefined
  leave?: (() => unknown) | undefined
}>()

const CODE_LENGTH = 6
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u

/* Переходу нужен `busy` формы, а форме — переход: он назначается следом. */
let depart: () => unknown
const {
  step,
  email,
  code,
  digits,
  busy,
  cooldown,
  error,
  isEmailRejected,
  isCodeRejected,
  submitEmail,
  submitCode,
  resend,
  back,
} = useOtpSignIn({
  send: (address, options) => send(address, options),
  verify: (address, otp, options) => verify(address, otp, options),
  describe: (failure, at) => describe?.(failure, at),
  onSignedIn: () => depart(),
})
depart = leave === undefined ? useSignInReturn({ route: useRoute(), navigate: navigateTo, busy }) : () => leave()

const addressError = ref<string>()
watch(email, () => {
  addressError.value = undefined
})
const refusal = computed(() => addressError.value ?? error.value)
/* Красное поле говорит «исправьте введённое»: обрыв, лимит и 5xx — не про него. */
const isFieldWrong = computed(
  () => addressError.value !== undefined || (step.value === 'email' ? isEmailRejected.value : isCodeRejected.value),
)

async function requestCode(): Promise<void> {
  if (ADDRESS.test(email.value)) await submitEmail()
  else addressError.value = 'Проверьте адрес: в нём ошибка'
}

/* Отвергнутый код стёрт — курсор в первую ячейку. */
const pin = useTemplateRef<{ inputsRef: { $el: HTMLElement }[] }>('pin')
watch(
  isCodeRejected,
  (isRejected) => {
    if (isRejected) pin.value?.inputsRef[0]?.$el.focus()
  },
  { flush: 'post' },
)

/* Своя пауза — минута, а предел писем на адрес просит ждать до суток: такой срок в секундах не прочитать. */
const waitLabel = computed((): string => {
  const seconds = cooldown.value
  if (seconds <= 60) return `Ещё раз через ${seconds} с`
  const minutes = Math.ceil(seconds / 60)
  return minutes < 60 ? `Ещё раз через ${minutes} мин` : `Ещё раз через ${Math.ceil(minutes / 60)} ч`
})

const isDev = import.meta.dev
const openDevLogin = (address: string): unknown =>
  navigateTo(`/api/dev-login?email=${encodeURIComponent(address)}`, { external: true })
</script>

<template>
  <main class="page">
    <slot name="backdrop">
      <div
        class="glow"
        aria-hidden="true"
      />
    </slot>

    <div
      class="column"
      :class="{ 'above-footer': $slots.footer }"
    >
      <slot name="logo">
        <h1
          class="wordmark"
          :style="{ '--chars': title.length, ...(gradient && { '--from': gradient[0], '--to': gradient[1] }) }"
        >
          {{ title }}
        </h1>
      </slot>

      <div class="panel">
        <UAlert
          v-if="notice"
          role="status"
          class="notice"
          variant="subtle"
          :color="notice.color ?? 'info'"
          :icon="notice.icon"
          :title="notice.text"
        />

        <Transition
          name="step"
          mode="out-in"
        >
          <!-- С `novalidate` об ошибке в адресе говорит форма, а не подсказка браузера на его языке. -->
          <form
            v-if="step === 'email'"
            key="email"
            novalidate
            class="step"
            @submit.prevent="requestCode"
          >
            <p
              v-if="hint"
              class="line"
            >
              {{ hint }}
            </p>
            <UFormField
              size="xl"
              :error="isFieldWrong ? refusal : undefined"
            >
              <UInput
                v-model="email"
                class="field"
                type="email"
                autocomplete="email"
                autofocus
                aria-label="Электронная почта"
                :placeholder="placeholder"
              />
              <template
                v-if="isFieldWrong"
                #error
              >
                <span role="alert">{{ refusal }}</span>
              </template>
            </UFormField>
            <p
              v-if="refusal && !isFieldWrong"
              class="refusal"
              role="alert"
            >
              {{ refusal }}
            </p>
            <!-- Не внутри `alert`: обратный отсчёт программа чтения с экрана повторяла бы каждую секунду. -->
            <p
              v-if="refusal && cooldown > 0"
              class="line small"
            >
              {{ waitLabel }}
            </p>
            <UButton
              type="submit"
              label="Получить код"
              block
              size="xl"
              :loading="busy"
              :disabled="email === ''"
            />
          </form>

          <form
            v-else
            key="code"
            class="step"
            @submit.prevent="submitCode"
          >
            <p class="line">{{ sentText(email) }}</p>
            <UFormField
              size="xl"
              :error="isFieldWrong ? refusal : undefined"
            >
              <UPinInput
                ref="pin"
                v-model="digits"
                class="cells"
                type="number"
                otp
                autofocus
                placeholder="0"
                :length="CODE_LENGTH"
                @complete="submitCode"
              />
              <template
                v-if="isFieldWrong"
                #error
              >
                <span role="alert">{{ refusal }}</span>
              </template>
            </UFormField>
            <p
              v-if="refusal && !isFieldWrong"
              class="refusal"
              role="alert"
            >
              {{ refusal }}
            </p>
            <UButton
              type="submit"
              label="Войти"
              block
              size="xl"
              :loading="busy"
              :disabled="code.join('').length < CODE_LENGTH"
            />
            <div class="actions">
              <UButton
                variant="link"
                color="neutral"
                size="sm"
                :disabled="busy"
                @click="back"
              >
                <svg
                  class="arrow"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path d="m12 19-7-7 7-7M19 12H5" />
                </svg>
                Другой email
              </UButton>
              <UButton
                variant="link"
                size="sm"
                :label="cooldown > 0 ? waitLabel : 'Отправить ещё раз'"
                :disabled="busy || cooldown > 0"
                @click="resend"
              />
            </div>
            <p
              v-if="codeHint"
              class="line small"
            >
              {{ codeHint }}
            </p>
          </form>
        </Transition>

        <div
          v-if="isDev && devLogins.length > 0 && step === 'email'"
          class="dev"
        >
          <USeparator label="dev" />
          <UButton
            v-for="address in devLogins"
            :key="address"
            block
            color="neutral"
            variant="subtle"
            size="sm"
            :label="address"
            @click="openDevLogin(address)"
          />
        </div>
      </div>
    </div>

    <slot name="footer" />
  </main>
</template>

<style scoped>
.page {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 100svh;
  width: 100%;
  overflow-x: clip;
  background: var(--ui-bg);
}

.column {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  box-sizing: border-box;
  padding: 18vh 1rem 3rem;
}

.above-footer {
  padding-bottom: 9rem;
}

.panel {
  width: 100%;
  max-width: 24rem;
  margin-top: 2.5rem;
}

@media (min-width: 640px) {
  .column {
    padding-top: 22vh;
  }

  .panel {
    margin-top: 3rem;
  }
}

.notice {
  margin-bottom: 1.5rem;
  backdrop-filter: blur(4px);
}

.step {
  display: grid;
  gap: 1.25rem;
}

.line {
  margin: 0;
  text-align: center;
  text-wrap: pretty;
  overflow-wrap: anywhere;
  color: var(--ui-text-muted);
}

.small {
  font-size: 0.875rem;
  line-height: 1.25rem;
}

/* Там же, где Nuxt UI пишет ошибку поля. */
.refusal {
  margin: -0.75rem 0 0;
  color: var(--ui-error);
}

.field {
  width: 100%;
}

.cells {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 0.375rem;
  width: 100%;
}

.cells :deep(input) {
  width: 100%;
  height: auto;
  aspect-ratio: 1;
  font-size: 1.5rem;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.arrow {
  width: 1rem;
  height: 1rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.dev {
  display: grid;
  gap: 0.75rem;
  margin-top: 1.5rem;
  opacity: 0;
  transition: opacity 0.3s;
}

.dev:hover,
.dev:focus-within {
  opacity: 1;
}

.glow {
  position: fixed;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(
      60rem 34rem at 50% -10rem,
      color-mix(in oklab, var(--ui-color-primary-500) 34%, transparent),
      transparent 70%
    ),
    radial-gradient(
      44rem 30rem at 50% 112%,
      color-mix(in oklab, var(--ui-color-primary-500) 14%, transparent),
      transparent 70%
    );
}

/* Размер — по длине названия: на телефоне оно занимает ширину формы и не вылезает за неё. */
.wordmark {
  --from: var(--ui-color-primary-400);
  --to: var(--ui-color-primary-700);
  --shine: rgb(0 0 0 / 35%);
  --spread: 70px;

  /* Фон — это и есть буквы: хвосты «р» и «у» ниже строки без запаса срезало бы. */
  margin: 0 0 -0.2em;
  padding-bottom: 0.2em;
  font-size: clamp(1.25rem, min(13vw, 180vw / var(--chars)), 4.75rem);
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.035em;
  white-space: nowrap;
  user-select: none;
  color: transparent;
  background-image:
    linear-gradient(
      90deg,
      transparent calc(50% - var(--spread)),
      var(--shine) 50%,
      transparent calc(50% + var(--spread))
    ),
    linear-gradient(90deg, var(--from), var(--to));
  background-size:
    calc(200% + var(--spread) * 2 + 2px) 100%,
    100% 100%;
  background-repeat: no-repeat;
  background-clip: text;
  animation: shimmer 6s ease-in-out infinite alternate;
}

.dark .wordmark {
  --from: var(--ui-color-primary-200);
  --to: var(--ui-color-primary-400);
  --shine: rgb(255 255 255 / 95%);
}

@keyframes shimmer {
  from {
    background-position:
      100% 0,
      0 0;
  }

  to {
    background-position:
      0 0,
      0 0;
  }
}

.step-enter-active,
.step-leave-active {
  transition: opacity 0.15s ease;
}

.step-enter-from,
.step-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .wordmark {
    background-image: linear-gradient(90deg, var(--from), var(--to));
    background-size: 100% 100%;
    animation: none;
  }
}
</style>
