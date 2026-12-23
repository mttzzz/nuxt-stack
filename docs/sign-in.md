# Вход по коду

Отказ Better Auth без исключений и состояние формы из двух шагов: адрес и код. Пакет ничего не показывает и в Better Auth сам не ходит:
`send` и `verify` — вызовы вашего клиента, `error` — готовый русский текст.

```vue
<!-- app/pages/auth/signin.vue -->
<script setup lang="ts">
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'
import { useOtpSignIn } from '@mttzzz/nuxt-stack/sign-in'

definePageMeta({ access: 'public' })

/* Переходу нужен `busy` формы, а форме — переход: он назначается следом. */
let openTarget: () => Promise<void>
const { step, email, code, digits, busy, cooldown, error, isCodeRejected, submitEmail, submitCode, resend, back } =
  useOtpSignIn({
    send: (address, options) => authClient.emailOtp.sendVerificationOtp({ email: address, type: 'sign-in' }, options),
    verify: (address, otp, options) => authClient.signIn.emailOtp({ email: address, otp }, options),
    onSignedIn: () => openTarget(),
  })
openTarget = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })

/* Отвергнутый код стёрт — курсор в первую ячейку, но не раньше, чем форма кончит отправку: до того `UForm` держит ячейки выключенными. */
const form = useTemplateRef('form')
const pin = useTemplateRef('pin')
watch(
  () => isCodeRejected.value && !form.value?.loading,
  (isReady) => {
    if (isReady) pin.value?.inputsRef[0]?.$el.focus()
  },
  { flush: 'post' },
)
</script>

<template>
  <UForm
    v-if="step === 'email'"
    @submit="submitEmail"
  >
    <UInput
      v-model="email"
      type="email"
      autocomplete="email"
      required
      autofocus
    />
    <UButton
      type="submit"
      :loading="busy"
      >Получить код</UButton
    >
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
  </UForm>

  <UForm
    v-else
    ref="form"
    @submit="submitCode"
  >
    <p>Код для {{ email }}</p>
    <UPinInput
      ref="pin"
      v-model="digits"
      type="number"
      :length="6"
      otp
      autofocus
      :color="isCodeRejected ? 'error' : undefined"
      :highlight="isCodeRejected"
      @complete="submitCode"
    />
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <UButton
      type="submit"
      :loading="busy"
      :disabled="code.join('').length < 6"
      >Войти</UButton
    >
    <UButton
      variant="link"
      :disabled="busy"
      @click="back"
      >Другой адрес</UButton
    >
    <UButton
      variant="link"
      :disabled="busy || cooldown > 0"
      @click="resend"
    >
      {{ cooldown > 0 ? `Ещё раз через ${cooldown} с` : 'Отправить ещё раз' }}
    </UButton>
  </UForm>
</template>
```

Клиенту нужен `emailOTPClient()`. `UAuthForm` не подойдёт: значения он держит у себя, и `email` с `code` к нему не подключить.

- Ячейки — `type="number"` с `v-model="digits"`. Без `type` телефон открывает буквы, а пробел из вставленного «012 340» занимает ячейку, и с
  `@complete` уходит неверный код. `digits` — тот же код числами, ведущий ноль цел; `code` — строками, для своих ячеек.
- Адрес здесь проверяет браузер (`type="email"`, `required`). Даёте `UForm` свою схему — добавьте ей `novalidate`: иначе негодный адрес остановит
  подсказка браузера на его языке, и до слов схемы не дойдёт.
- **`options` передавайте клиенту вторым аргументом**: из ответа берётся срок паузы (`X-Retry-After`, `Retry-After`), в ответе клиента
  заголовков нет.
- `onSignedIn` зовётся после ответа. Не уводите из `onSuccess`: сессию Better Auth перечитывает только вслед за ним.
- После удачного кода `busy` остаётся `true`, пока браузер уходит. На шаге OAuth (`?sig=…`) `openTarget()` не делает ничего: дальше ведёт
  ответ сервера.
- Код стирается и `isCodeRejected` загорается, только когда сервер его отверг (4xx, кроме 429). После обрыва, срока и 5xx код на месте, и
  «Войти» отправит его снова.
- Адрес приводится к строчным при вводе и переживает «назад». На шаге кода `email` — тот, на который код ушёл (поле могли поправить, пока он
  отправлялся), и он не меняется.
- `cooldown` — секунды до повторной отправки на этот адрес, своя у каждого: по умолчанию 60, `cooldownSeconds: 0` выключает, вместе с
  серверной. Пока она идёт, `submitEmail` с тем же адресом открывает ввод кода без нового запроса. Серверная пауза бывает и в сутки — подпись
  под такой срок делайте сами.
- Свои слова — `describe: (failure, step) => …`; `step` — что не получилось: `'email'` (запрос кода, и повторный) или `'code'`; `undefined` —
  слова пакета. `failure.code`, `failure.status`, `failure.data` — тело отказа.
- Для остальных вызовов клиента — `authCall`: `const { data, failure } = await authCall(() => authClient.signOut())`. Он не бросает: любой
  бросок клиента — `failure.kind === 'network'`, `{ error }` — `failure` с `status`, `code` и телом.
- Советуем `emailOTP({ resendStrategy: 'reuse' })`: повторный запрос шлёт тот же код, и первое письмо не перестаёт работать. Счётчик попыток не
  обнуляется; при `storeOTP: 'hashed'` настройка не действует.
- Отказ из `sendVerificationOTP` Better Auth только пишет в лог и отвечает 200: свой лимит кодов ставьте в `hooks.before`.
