<script setup lang="ts">
/* СТРАНИЦА ВХОДА ПО КОДУ на Nuxt UI: два шага, отказы, повтор письма и возврат туда, куда человек шёл. Цвета, шрифт и скругления — темы
   проекта; логотип, фон и слова — пропсы и слоты. Значки нарисованы здесь: в набор иконок сборки названные в пакете не попадают. */

import { navigateTo, preloadRouteComponents, useNuxtApp, useRoute } from 'nuxt/app'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'

import { UAlert, UButton, UFormField, UInput, UPinInput, USeparator } from '#components'

import { useSignInReturn } from '../access/client/index.ts'
import { pageAfterSignIn } from '../access/client/sign-in.ts'
import { ADDRESS } from './address.ts'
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

/* Пароля нет, и сохранить один логин менеджеры паролей сами не предлагают. */
const LAST_EMAIL = 'nuxt-stack:last-email'
/* Телефон выгружает вкладку, пока человек в почте: он вернулся с кодом, а форма снова просит адрес. */
const SENT_CODE = 'nuxt-stack:sent-code'
const SENT_CODE_MS = 10 * 60_000

/* Хранилище бывает закрыто: вход важнее. */
function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {}
}
function kept(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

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
  resume,
} = useOtpSignIn({
  send: (address, options) => send(address, options),
  verify: (address, otp, options) => verify(address, otp, options),
  describe: (failure, at) => describe?.(failure, at),
  onSent: (address) => {
    keep(SENT_CODE, `${Date.now()} ${address}`)
  },
  onSignedIn: () => {
    keep(LAST_EMAIL, email.value)
    keep(SENT_CODE, '')
    return depart()
  },
})
const route = useRoute()
depart = leave === undefined ? useSignInReturn({ route, navigate: navigateTo, busy }) : () => leave()
/* Письма человек ждёт дольше, чем едет код страницы, на которую он вернётся: после последней цифры она откроется сразу. */
watch(step, (at) => {
  const next = leave === undefined && at === 'code' ? pageAfterSignIn(route.query) : undefined
  if (next !== undefined) void preloadRouteComponents(next)
})

/* Форма бывает и в готовом HTML, и пока едет приложение, в ней уже печатают, а менеджер паролей — подставляет. Читаем поле раньше, чем Vue
   запишет в него своё. Только при первом открытии: при переходе на экране ещё прежняя страница. */
if (import.meta.client && useNuxtApp().isHydrating) {
  email.value = document.querySelector<HTMLInputElement>('input[name="email"]')?.value ?? ''
}
const isStarted = ref(false)

/* Nuxt UI takes `autofocus` as its own prop and focuses from script, once the app has started. A drawn form carries the attribute too, so that the keys
   of whoever just types before that reach it. By its `^` name: the compiler of server rendering drops the `.attr` modifier. */
const drawnFocus = import.meta.server ? { '^autofocus': true } : {}

const addressError = ref<string>()
watch(email, () => {
  addressError.value = undefined
})
const refusal = computed(() => addressError.value ?? error.value)
/* Красное поле говорит «исправьте введённое»: обрыв, лимит и 5xx — не про него. */
const isFieldWrong = computed(
  () => addressError.value !== undefined || (step.value === 'email' ? isEmailRejected.value : isCodeRejected.value),
)

const field = useTemplateRef<{ inputRef: HTMLInputElement | null }>('field')
const pin = useTemplateRef<{ inputsRef: { $el: HTMLElement }[] }>('pin')
/** Курсор — в первую пустую ячейку. */
function focusCode(): void {
  const filled = code.value.filter((cell) => cell !== '').length
  pin.value?.inputsRef[Math.min(filled, CODE_LENGTH - 1)]?.$el.focus()
}

/* Код из Почты macOS и Safari предлагают полю, в которое вошёл сам человек: щелчком или нажатием. Курсор, поставленный скриптом после
   ответа сервера, они не считают. Поэтому ячейки появляются и берут фокус внутри нажатия «Получить код», а видны — когда код ушёл. */
const isRequesting = ref(false)
async function requestCode(): Promise<void> {
  if (busy.value) return
  if (!ADDRESS.test(email.value)) {
    addressError.value = 'Проверьте адрес: в нём ошибка'
    return
  }
  isRequesting.value = true
  await nextTick()
  focusCode()
  await submitEmail()
  isRequesting.value = false
  if (step.value === 'email') {
    digits.value = []
    field.value?.inputRef?.focus()
  } else {
    /* Пока письмо уходило, человек мог щёлкнуть мимо. */
    focusCode()
    await submitWhole()
  }
}

/* Прошлый код могут подставить и раньше, чем ушёл новый. */
async function submitWhole(): Promise<void> {
  if (step.value === 'code' && code.value.join('').length === CODE_LENGTH) await submitCode()
}

async function requestAgain(): Promise<void> {
  focusCode()
  await resend()
}

/* Подсказку закрыли или письмо пришло позже: щелчок в пустое место зовёт её снова. Выделенный мышью текст не сбиваем. */
function onPageClick({ target }: MouseEvent): void {
  if (step.value !== 'code' || !(target instanceof Element) || target.closest('a, button, input') !== null) return
  if (getSelection()?.isCollapsed !== false) focusCode()
}

/* Отвергнутый код стёрт — курсор в первую ячейку. */
watch(
  isCodeRejected,
  (isRejected) => {
    if (isRejected) focusCode()
  },
  { flush: 'post' },
)

onMounted(async () => {
  isStarted.value = true
  const typed = email.value
  const [sentAt, sentTo = ''] = kept(SENT_CODE).split(' ')
  /* What was typed before the start outranks what is remembered. The same address, begun or whole, is the same person back with a code. A whole one that
     is only the beginning of the remembered one is a typo put right: the code went to the wrong address. */
  const isSame = typed === sentTo || (sentTo.startsWith(typed) && !ADDRESS.test(typed))
  if (ADDRESS.test(sentTo) && isSame && Date.now() - Number(sentAt) < SENT_CODE_MS) {
    resume(sentTo, Number(sentAt))
    await nextTick()
    focusCode()
    return
  }
  const last = kept(LAST_EMAIL)
  if (typed !== '' || !ADDRESS.test(last)) return
  email.value = last
  await nextTick()
  /* Другой человек просто печатает свой адрес поверх. */
  field.value?.inputRef?.select()
})

function changeEmail(): void {
  keep(SENT_CODE, '')
  back()
}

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
  <main
    class="page"
    @click="onPageClick"
  >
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

        <div class="steps">
          <!-- С `novalidate` об ошибке в адресе говорит форма, а не подсказка браузера на его языке. -->
          <form
            v-if="step === 'email'"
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
              <!-- `username`: для менеджера паролей адрес — это логин. -->
              <UInput
                ref="field"
                v-model="email"
                class="field"
                type="email"
                name="email"
                autocomplete="username"
                autofocus
                v-bind="drawnFocus"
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
            <!-- До запуска выключена: включённую по Enter отправил бы сам браузер, и адрес человека остался бы в журнале сервера. -->
            <UButton
              type="submit"
              label="Получить код"
              block
              size="xl"
              :loading="busy"
              :disabled="!isStarted || email === ''"
            />
            <!-- The form is drawn by the server and looks ready, but its code is still on the way or will never come. -->
            <p
              v-if="!isStarted"
              class="line small late"
            >
              Загрузка идёт дольше обычного. Подождите или <a href="">обновите страницу</a>.
            </p>
          </form>

          <form
            v-if="step === 'code' || isRequesting"
            class="step"
            :class="{ waiting: step === 'email' }"
            @submit.prevent="submitWhole"
          >
            <!-- Без логина в форме менеджер паролей принял бы за него первую ячейку, а спрятанное через `display` он не считает. -->
            <input
              class="login"
              type="email"
              name="email"
              autocomplete="username"
              tabindex="-1"
              aria-hidden="true"
              :value="email"
            />
            <p class="line">{{ step === 'code' ? sentText(email) : '\u00A0' }}</p>
            <UFormField
              size="xl"
              :error="isCodeRejected ? refusal : undefined"
            >
              <UPinInput
                ref="pin"
                v-model="digits"
                class="cells"
                type="number"
                otp
                placeholder="0"
                :length="CODE_LENGTH"
                @complete="submitWhole"
              />
              <template
                v-if="isCodeRejected"
                #error
              >
                <span role="alert">{{ refusal }}</span>
              </template>
            </UFormField>
            <p
              v-if="step === 'code' && refusal && !isCodeRejected"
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
                @click="changeEmail"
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
                @click="requestAgain"
              />
            </div>
            <p
              v-if="codeHint"
              class="line small"
            >
              {{ codeHint }}
            </p>
          </form>
        </div>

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

.steps {
  position: relative;
}

.step {
  display: grid;
  gap: 1.25rem;
  animation: appear 0.15s ease;
}

.waiting {
  position: absolute;
  inset: 0 0 auto;
  opacity: 0;
  pointer-events: none;
  animation: none;
}

.login {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
}

@keyframes appear {
  from {
    opacity: 0;
  }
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

/* Shown by CSS alone, as on the loading screen: there is no script to do it. Out of the flow, so that the form does not jump when the app starts. */
.late {
  position: absolute;
  inset: calc(100% + 1.25rem) 0 auto;
  animation: late 0.25s 8s both;
}

.late a {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}

@keyframes late {
  from {
    opacity: 0;
    visibility: hidden;
  }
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

@media (prefers-reduced-motion: reduce) {
  .wordmark {
    background-image: linear-gradient(90deg, var(--from), var(--to));
    background-size: 100% 100%;
    animation: none;
  }
}
</style>
