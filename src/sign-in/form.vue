<script setup lang="ts">
/* CODE SIGN-IN PAGE on Nuxt UI: two steps, refusals, resending the email and returning to where
   the person was heading. Colors, font and corner radii come from the project's themes; logo, background
   and wording are props and slots. The icons are drawn here: those named in the package do not get into
   the build's icon set. */

import { navigateTo, preloadRouteComponents, useNuxtApp, useRoute } from 'nuxt/app'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'

import { UAlert, UButton, UFormField, UInput, UPinInput, USeparator } from '#components'

import { useSignInReturn } from '../access/client/index.ts'
import { pageAfterSignIn } from '../access/client/sign-in.ts'
import { hasKeys } from '../has-keys.ts'
import { nowSaid } from '../words/index.ts'
import { say } from '../words/sign-in/index.ts'
import { ADDRESS } from './address.ts'
import { type AuthAnswer, type AuthFailure, type AuthFetchOptions, type SignInStep, useOtpSignIn } from './index.ts'

/* What each prop means is in form.d.vue.ts. */
const {
  title = '',
  gradient,
  notice,
  hint = '',
  placeholder = 'you@example.com',
  sentText = (email: string) => say.sentTo(email),
  codeHint = say.codeHint,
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

/* There is no password, and password managers do not offer to save a login alone on their own. */
const LAST_EMAIL = 'nuxt-stack:last-email'
/* The phone unloads the tab while the person is in their mail: they return with the code, and the form asks for the address again. */
const SENT_CODE = 'nuxt-stack:sent-code'
const SENT_CODE_MS = 10 * 60_000

/* Storage can be blocked: signing in matters more. */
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

/* The navigation needs the form's `busy`, and the form needs the navigation: it is assigned right after. */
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
/* A person waits longer for the email than it takes to load the code of the page they will return to:
   after the last digit it opens immediately. */
watch(step, (at) => {
  const next = leave === undefined && at === 'code' ? pageAfterSignIn(route.query) : undefined
  if (next !== undefined) void preloadRouteComponents(next)
})

/* The form can also be in the server-rendered HTML, and while the app is loading, people already type in it,
   and a password manager fills it in. We read the field before Vue writes its own value into it.
   Only on the first open: during a navigation the previous page is still on screen. */
if (import.meta.client && useNuxtApp().isHydrating) {
  const drawn = document.querySelector<HTMLInputElement>('input[name="email"]')
  email.value = drawn?.value ?? ''
  /* The drawn form asks for the focus on every device. A finger's screen gives it back, unless the person has pressed something already. */
  if (!hasKeys() && email.value === '' && navigator.userActivation?.hasBeenActive === false) drawn?.blur()
}
const isStarted = ref(false)

/* Nuxt UI takes `autofocus` as its own prop and focuses from script, once the app has started. A drawn form carries the attribute too, so that the keys
   of whoever just types before that reach it. By its `^` name: the compiler of server rendering drops the `.attr` modifier. */
const drawnFocus = import.meta.server ? { '^autofocus': true } : {}

const addressError = ref<string>()
watch(email, () => {
  addressError.value = undefined
})
const refusal = computed(() => nowSaid(addressError.value ?? error.value))
/* A red field says "fix what you entered": a dropped connection, a rate limit and 5xx are not about it. */
const isFieldWrong = computed(
  () => addressError.value !== undefined || (step.value === 'email' ? isEmailRejected.value : isCodeRejected.value),
)

const field = useTemplateRef<{ inputRef: HTMLInputElement | null }>('field')
const pin = useTemplateRef<{ inputsRef: { $el: HTMLElement }[] }>('pin')
/** Cursor goes to the first empty cell. */
function focusCode(): void {
  const filled = code.value.filter((cell) => cell !== '').length
  pin.value?.inputsRef[Math.min(filled, CODE_LENGTH - 1)]?.$el.focus()
}

/* macOS Mail and Safari offer the code to a field that the user entered themselves: by click or key press.
   A cursor placed by a script after the server response doesn't count for them. So the cells appear
   and take focus within the «Получить код» press, and become visible once the code is sent. */
const isRequesting = ref(false)
async function requestCode(): Promise<void> {
  if (busy.value) return
  if (!ADDRESS.test(email.value)) {
    addressError.value = say.codes.INVALID_EMAIL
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
    /* While the email was being sent, the user could have clicked elsewhere. */
    focusCode()
    await submitWhole()
  }
}

/* The previous code may get filled in even before the new one is sent. */
async function submitWhole(): Promise<void> {
  if (step.value === 'code' && code.value.join('').length === CODE_LENGTH) await submitCode()
}

async function requestAgain(): Promise<void> {
  focusCode()
  await resend()
}

/* The suggestion was closed or the email arrived later: a click on empty space brings it up again. Don't break a mouse text selection. */
function onPageClick({ target }: MouseEvent): void {
  if (step.value !== 'code' || !(target instanceof Element) || target.closest('a, button, input') !== null) return
  if (getSelection()?.isCollapsed !== false) focusCode()
}

/* The rejected code is erased: cursor goes to the first cell. */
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
  /* A different person just types their address over it. */
  field.value?.inputRef?.select()
})

function changeEmail(): void {
  keep(SENT_CODE, '')
  back()
}

/* Our own pause is a minute, but the per-address email limit asks to wait up to a day: such a wait is unreadable in seconds. */
const waitLabel = computed((): string => {
  const seconds = cooldown.value
  if (seconds <= 60) return say.againInSeconds(seconds)
  const minutes = Math.ceil(seconds / 60)
  return minutes < 60 ? say.againInMinutes(minutes) : say.againInHours(Math.ceil(minutes / 60))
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
          <!-- The words once more for the light to fall on: a "text" of CSS, so neither a reader nor a search of the page meets them twice.
               The server draws the words alone. -->
          <span
            v-if="isStarted"
            class="shine"
            aria-hidden="true"
          >
            <span
              class="lit"
              :data-title="title"
            />
          </span>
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
          <!-- With `novalidate`, the form reports an address error, not the browser's tooltip in the browser's language. -->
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
              <!-- `username`: to a password manager, the address is the login. -->
              <UInput
                ref="field"
                v-model="email"
                class="field"
                type="email"
                name="email"
                autocomplete="username"
                :autofocus="hasKeys()"
                v-bind="drawnFocus"
                :aria-label="say.email"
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
            <!-- Not inside `alert`: a screen reader would repeat the countdown every second. -->
            <p
              v-if="refusal && cooldown > 0"
              class="line small"
            >
              {{ waitLabel }}
            </p>
            <!-- Disabled until the app has started: if enabled, Enter would make the browser itself submit,
                 and the user's address would end up in the server log. -->
            <UButton
              type="submit"
              :label="say.getCode"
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
              {{ say.slow }} <a href="">{{ say.reload }}</a
              >.
            </p>
          </form>

          <form
            v-if="step === 'code' || isRequesting"
            class="step"
            :class="{ waiting: step === 'email' }"
            @submit.prevent="submitWhole"
          >
            <!-- Without a login in the form, a password manager would take the first cell for the login,
                 and it ignores a login field hidden with `display`. -->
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
              :label="say.signIn"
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
                {{ say.otherEmail }}
              </UButton>
              <UButton
                variant="link"
                size="sm"
                :label="cooldown > 0 ? waitLabel : say.sendAgain"
                :disabled="busy || cooldown > 0"
                @click="requestAgain"
              />
            </div>
            <p
              v-if="codeHint"
              class="line small"
            >
              {{ nowSaid(codeHint) }}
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
  min-height: calc(100svh - var(--status-room, 0px));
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
  padding: calc((100vh - var(--status-room, 0px)) * 0.18) 1rem 3rem;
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
    padding-top: calc((100vh - var(--status-room, 0px)) * 0.22);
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

/* Same place where Nuxt UI shows a field error. */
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
  inset: var(--status-room, 0px) 0 0;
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

/* Size follows the name's length: on a phone it fills the form width and doesn't overflow it. */
.wordmark {
  --from: var(--ui-color-primary-400);
  --to: var(--ui-color-primary-700);
  --shine: rgb(0 0 0 / 35%);
  --spread: 70px;

  position: relative;
  overflow: hidden;
  /* The background is the letters themselves: without spare room, the descenders of «р» and «у» below the line would be cut off. */
  margin: 0 0 -0.2em;
  padding-bottom: 0.2em;
  font-size: clamp(1.25rem, min(13vw, 180vw / var(--chars)), 4.75rem);
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.035em;
  white-space: nowrap;
  user-select: none;
  color: transparent;
  background-image: linear-gradient(90deg, var(--from), var(--to));
  background-clip: text;
}

/* A beam of light goes over the letters and back, and only `transform` moves: the graphics card does it alone, while a moving background
   would have the letters drawn anew sixty times a second for as long as the page is open. The beam is a mask at the left edge of a strip,
   and the lit letters inside go the other way by as much, so they stand still. */
.shine,
.lit {
  position: absolute;
  inset: 0;
}

.shine {
  --beam: linear-gradient(90deg, transparent, #000, transparent) 0 0 / calc(var(--spread) * 2) 100% no-repeat;

  -webkit-mask: var(--beam);
  mask: var(--beam);
  animation: beam 6s ease-in-out infinite alternate;
}

.lit {
  color: var(--shine);
  animation: letters 6s ease-in-out infinite alternate;
}

.lit::before {
  content: attr(data-title);
}

.dark .wordmark {
  --from: var(--ui-color-primary-200);
  --to: var(--ui-color-primary-400);
  --shine: rgb(255 255 255 / 95%);
}

@keyframes beam {
  from {
    transform: translateX(calc(var(--spread) * -2 - 1px));
  }

  to {
    transform: translateX(calc(100% + 1px));
  }
}

@keyframes letters {
  from {
    transform: translateX(calc(var(--spread) * 2 + 1px));
  }

  to {
    transform: translateX(calc(-100% - 1px));
  }
}

@media (prefers-reduced-motion: reduce) {
  .shine {
    display: none;
  }
}
</style>
