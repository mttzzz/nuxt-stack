# Вход по коду

Страница входа, письмо с кодом, предел таких писем на адрес и ручки Better Auth, открытые снаружи. От проекта — название или логотип, цвета темы и
вызовы его клиента.

## Страница — `/sign-in/form`

```vue
<!-- app/pages/auth/signin.vue -->
<script setup lang="ts">
import type { AuthFetchOptions } from '@mttzzz/nuxt-stack/sign-in'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

definePageMeta({ layout: false, access: 'public' })

const send = (email: string, options: AuthFetchOptions) =>
  authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' }, options)
const verify = (email: string, otp: string, options: AuthFetchOptions) =>
  authClient.signIn.emailOtp({ email, otp }, options)
</script>

<template>
  <SignInForm
    title="my-app.example.com"
    :send="send"
    :verify="verify"
  />
</template>
```

Нужны Nuxt UI, `emailOTPClient()` и `provideAccess` (им форма узнаёт о входе в соседней вкладке). Ни `@source` для Tailwind, ни иконок добавлять не
надо. Цвета, шрифт, скругления и светлая тема — из темы проекта.

| Проп        | Что это                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------- |
| `title`     | название крупной надписью с переливом; `gradient` — свои цвета её краёв                   |
| `notice`    | плашка над формой `{ text, color?, icon? }`: сессия закончилась, приложение просит доступ |
| `hint`      | строка над полем адреса                                                                   |
| `sentText`  | куда ушёл код: `(email) => …`                                                             |
| `codeHint`  | «Нет письма? Проверьте папку «Спам»»; пустая строка убирает                               |
| `describe`  | свои слова отказа, как у `useOtpSignIn`                                                   |
| `devLogins` | адреса для входа без кода в dev: кнопки ведут на `/api/dev-login?email=…`                 |
| `leave`     | уйти со страницы по-своему. Без него — возврат по `?redirect=`, как у `useSignInReturn`   |

**`devLogins` — только `import.meta.dev ? ['dev@example.com'] : []`**: кнопок в прод-сборке нет, а сам список без этого условия едет в неё вместе с адресами.

Слоты: `logo` вместо названия, `backdrop` вместо подсветки, `footer` внизу страницы.

- Шестая цифра отправляет код сама. После неверного кода ячейки пусты, курсор в первой; после обрыва код на месте.
- Причина отказа стоит под полем с `role="alert"`. Тосту о ней больше не нужно.
- **Код из Почты macOS предлагает сразу:** курсор встаёт в ячейки внутри нажатия «Получить код», поставленный позже скриптом она не считает.
  Письмо задержалось или подсказку закрыли — её вернёт щелчок в любое пустое место.
- Адрес последнего вошедшего подставлен (`localStorage`, `nuxt-stack:last-email`) и выделен: другой человек печатает поверх. На общем компьютере
  он виден следующему. Менеджеру паролей поле названо логином (`autocomplete="username"`).
- **Вкладку выгрузили, пока человек в почте** (так делают телефоны) — форма открывается сразу на вводе кода: десять минут после отправки она
  помнит адрес (`localStorage`, `nuxt-stack:sent-code`). Вход и «Другой email» его забывают. Тест, который запросил код и открыл страницу
  заново, увидит ячейки.
- Пока человек ищет письмо, форма берёт код страницы, на которую он вернётся: после последней цифры она открывается сразу.
- Ячейки на странице есть уже во время запроса кода, только прозрачные. Тест, которому важен шаг, ждёт слова «Код отправлен».
- Гость ждёт JavaScript, чтобы увидеть форму. Чтобы она приходила готовым HTML — [`stack.openPages`](open-pages.md).
- Страница сама занимает экран и прокручивается. Макет с `overflow: hidden` обрежет её на низком экране, поэтому `layout: false`.

## Письмо — `/mail/code-letter`

```ts
import { codeLetter } from '@mttzzz/nuxt-stack/mail/code-letter'

const brand = { name: 'my-app.example.com', url: 'https://my-app.example.com', colors: ['#c084fc', '#fb923c'] } as const

const { subject, html, text } = codeLetter({ code: otp, brand })
await mailer.send({ from, to: email, subject, html, text })
```

- `colors` — основной и второй: им точки названия и первая половина кода. Карточка тёмная, оба должны на ней читаться; её цвет — `brand.card`.
- `expiresInSeconds` — тот же, что `expiresIn` у `emailOTP`; по умолчанию 300. Письмо о сроке не знает само.
- Код для другого — `title`, `subject`, `unasked`: `title: 'Код для смены адреса'`.
- `previewCode: false` убирает код из строки предпросмотра: иначе он виден в уведомлении на заблокированном экране.

## Что отвечает снаружи — `portal()`

Вкладка зовёт у Better Auth четыре–шесть ручек, а отвечает он с плагинами на полсотни: отдаёт токены чужих сессий, меняет людей мимо ваших правил.
Новая версия приносит ещё. С плагином `portal()` снаружи отвечает только названное:

```ts
// server/utils/auth.ts
import { portal, rethrowSessionReadFailure } from '@mttzzz/nuxt-stack/better-auth'
import { admin, createAccessControl, customSession, emailOTP } from 'better-auth/plugins'

const ac = createAccessControl({ user: ['impersonate', 'impersonate-admins'] })

export const auth = betterAuth({
  // logger, baseURL, database, cookie, session — ваши
  plugins: [
    portal({ open: ['/admin/impersonate-user', '/admin/stop-impersonating'] }),
    admin({
      ac,
      adminRoles: ['admin', 'super-admin'],
      roles: {
        user: ac.newRole({ user: [] }),
        admin: ac.newRole({ user: ['impersonate'] }),
        'super-admin': ac.newRole({ user: ['impersonate', 'impersonate-admins'] }),
      },
    }),
    customSession((data) => withPortalFields(data).catch(rethrowSessionReadFailure)),
    emailOTP({ disableSignUp: true, sendVerificationOTP }),
  ],
})
```

- Вход открыт и так: `/get-session`, `/sign-out`, `/email-otp/send-verification-otp`, `/sign-in/email-otp`. Остальное, что зовёт вкладка, назовите в
  `open`; `:имя` в записи — любой один кусок пути.
- Прочее — 404 без тела, и ручка нового плагина или новой версии сама не откроется. Серверным вызовам `auth.api.*` это не мешает.
- **Answers over HTTP carry no session token.** `/get-session`, the sign-in and impersonation answer without `session.token` and `token`: the
  cookie is `HttpOnly` so that a script of the page cannot read that value. The client's types still promise the field, in the tab it is
  `undefined`. `auth.api.*` keeps it. A list of sessions named in `open` comes without tokens too: end sessions by `id`
  ([docs/sessions.md](sessions.md)).
- **Свои роли назовите плагину `admin`:** сам он знает только `user` и `admin`, и супер-админу во входе «как» отказал бы. Входить под теми, кто в
  `adminRoles`, даёт `impersonate-admins`. Тоньше — [правило людей](people.md#вход-как).
- Внутри — [предел писем на адрес](#предел-писем-на-адрес) (`codeQuota`), [отказ незнакомому](#незнакомый-адрес) (`unknownEmail`) и адрес клиента за
  шлюзом. `disabledPaths`, `clientAddressOptions`, `createCodeQuota` и `refuseUnknownEmail` из конфига уберите. Своя `advanced.ipAddress` главнее.
- **Стоит первым в `plugins`**: плагин до него ответил бы сам. Не на месте — Better Auth не запустится.
- Хук `hooks.before` проекта идёт раньше, и его отказ предел не тратит. Адрес поправляйте на месте, `ctx.body.email = …`: о подменённом через
  `return { context }` не узнают ни предел, ни отказ незнакомому.
- `logger` остаётся строкой конфига: журнал Better Auth создаёт раньше плагинов.
- Закрытую ручку зовёт ваша же страница — `warn`, своя issue на каждую: в `open` её забыли. Сканеры, проверки и чужие программы — строка в
  журнале. Своё вместо этого — `onClosed: (path) => …`.

Опечатка в `open` видна только на проде, поэтому список держит тест. `openPaths` падает на записи, которая ничего не открывает, и на подключении
приложения, которому чего-то не хватит:

```ts
import { openPaths } from '@mttzzz/nuxt-stack/better-auth'

test('снаружи отвечает только это', async () => {
  expect(await openPaths(auth)).toEqual([
    '/admin/impersonate-user',
    '/admin/stop-impersonating',
    '/email-otp/send-verification-otp',
    '/get-session',
    '/sign-in/email-otp',
    '/sign-out',
  ])
})
```

### К порталу подключается внешнее приложение

У провайдера OAuth (`mcp()`, `oauthProvider()`) адреса зовёт не вкладка, и по коду страниц их не найти. Закрытый рвёт подключение:

| В `open`                                           | Кто зовёт                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| `/.well-known/oauth-protected-resource/mcp`        | приложение: кто выдаёт доступ; хвост — путь вашего ресурса         |
| `/.well-known/oauth-authorization-server/api/auth` | приложение: адреса входа и токена; хвост — путь Better Auth        |
| `/oauth2/authorize`                                | браузер человека, которого привело приложение                      |
| `/oauth2/consent`                                  | ваша страница согласия                                             |
| `/oauth2/token`                                    | приложение: токен и его продление                                  |
| `/oauth2/revoke`                                   | приложение: человек его отключил; закрыта — доступ останется живым |
| `/jwks`                                            | тот, кто проверяет подпись по HTTP                                 |
| `/error`                                           | браузер: отказ, который приложению не вернуть; нужен не всем, ниже |

- **`/jwks` чаще всего зовёт сам портал**: задан `jwksUrl` у `requireMcpAuth` — без этой ручки не пройдёт ни один запрос к ресурсу. Не задан —
  ключи берутся в процессе, и ручку можно не открывать.
- **`/error`** не открываете — задайте `onAPIError: { errorURL }`. Иначе человек, которого привело неизвестное приложение, увидит пустую страницу.
- Документы `/.well-known/…` отдают плагины, а не ручки: пишите адрес целиком, без `:имя`.
- `/oauth2/register` — только если приложения регистрируются сами. `/token` плагина `jwt` меняет сессию вкладки на JWT, подписанный тем же ключом:
  не открывайте.
- Перед переходом сверьте список с журналом шлюза: что под `/api/auth` и `/.well-known` зовут на самом деле.

## Предел писем на адрес

Лимитер Better Auth считает запросы с одного IP: с многих IP чужой ящик можно залить письмами от вашего домена. `portal()` держит предел сам — 10
писем в час и 30 в сутки; свой — `portal({ codeQuota: { perHour, perDay } })`.

- Сверх предела — 429 `CODE_QUOTA_EXCEEDED` с `Retry-After`: форма покажет причину и сколько ждать.
- Счётчик — в памяти пода: подов несколько — предел у каждого свой, после выкатки — заново. Общий — в Redis,
  `codeQuota: { redis: { client: () => redis, prefix: 'my-app' } }`, или в базе, `codeQuota: { db }`: тогда мигратору нужен шаг
  `codeQuotaSchema()` из `/better-auth/migrate`. **Поды ходят не под ролью мигратора — обязательно `{ appRole: 'my_app' }`**: без прав на таблицу предела нет,
  письма уходят все, а говорит об этом только `warn` в журнале.
- Хранилище не отвечает — письмо уходит без предела. Забыли шаг мигратора — тоже, но с `warn` в журнале и Sentry.
- Обратная сторона: кто знает адрес, может выбрать его предел и на час закрыть ему новые коды. Уже вошедших это не касается, а отправленный код
  действует.
- В самом `sendVerificationOTP` пределу не место: исключение оттуда Better Auth только пишет в лог и отвечает 200.

Без `portal()` — в своём хуке, с теми же настройками:

```ts
import { createCodeQuota, refuseUnknownEmail } from '@mttzzz/nuxt-stack/better-auth'

const codeQuota = createCodeQuota()

betterAuth({
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      await codeQuota(ctx)
      await refuseUnknownEmail(ctx)
      // остальное — ваше
    }),
  },
})
```

## Незнакомый адрес

С `disableSignUp: true` Better Auth адресу не из базы письма не шлёт, но отвечает успехом. Форма обещает код, и человек с опечаткой в адресе ищет
его в «Спаме». `portal()` (а без него `refuseUnknownEmail`) отвечает 403 `EMAIL_NOT_ALLOWED` со словами, и форма показывает их под полем.

- Заблокированному (`banned` плагина `admin`, срок учтён) — 403 `BANNED_USER` сразу, а не после того, как он ввёл код.
- **Отказ говорит, есть ли адрес в портале.** Где это тайна (админка), — `unknownEmail: 'allow'`, а в `codeHint` предупредите: «Письмо придёт, если этот
  адрес есть в списке». То же, когда регистрация открыта.
- Список доступа не в таблице людей — нужна своя проверка в `hooks.before`: `throw ctx.error('FORBIDDEN', { code: 'EMAIL_NOT_ALLOWED', message: '…' })`.
- В журнале остаётся строка с доменом адреса: опечатка чаще всего в нём.
- `logger.level` у `betterAuth` не задавайте: с ним Better Auth печатает каждый отказ ещё и сам, ошибкой, и опечатка приходит в Sentry. Умолчание —
  тот же `warn`. Держит гард `authLog`.

## Своя форма — `/sign-in`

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
      name="email"
      autocomplete="username"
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
- Подсказку с кодом из Почты macOS и Safari показывают полю, в которое вошёл сам человек. С `autofocus` после ответа сервера, как здесь, ей нужен
  щелчок мимо и обратно; `/sign-in/form` обходится без него.
- `onSignedIn` зовётся после ответа. Не уводите из `onSuccess`: сессию Better Auth перечитывает только вслед за ним.
- После удачного кода `busy` остаётся `true`, пока браузер уходит. На шаге OAuth (`?sig=…`) `openTarget()` не делает ничего: дальше ведёт
  ответ сервера.
- Код стирается и `isCodeRejected` загорается, только когда сервер его отверг (4xx, кроме 429). После обрыва, срока и 5xx код на месте, и
  «Войти» отправит его снова.
- `isEmailRejected` — то же про адрес: 4xx, кроме 429. Красьте поле по нему, а не по `error`: обрыв и лимит адреса не касаются.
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
