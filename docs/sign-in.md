# Sign-in by code

The sign-in page, the email with the code, the limit on such emails per address, and the Better Auth endpoints open to the outside. The project supplies its name or logo, the theme colors and
the calls of its client.

## The page — `/sign-in/form`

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

Nuxt UI, `emailOTPClient()` and `provideAccess` are required (through the latter the form learns of a sign-in in a neighboring tab). There is no need to add either a `@source` for Tailwind or icons. Colors, font, corner rounding and the light theme come from the project's theme.

| Prop        | What it is                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| `title`     | the name in large shimmering lettering; `gradient` sets your own colors for its edges                |
| `notice`    | a badge above the form `{ text, color?, icon? }`: the session has ended, an app is asking for access |
| `hint`      | a line above the address field                                                                       |
| `sentText`  | where the code went: `(email) => …`                                                                  |
| `codeHint`  | «Нет письма? Проверьте папку «Спам»»; an empty string removes it                                     |
| `describe`  | your own refusal wording, as in `useOtpSignIn`                                                       |
| `devLogins` | addresses for sign-in without a code in dev: the buttons lead to `/api/dev-login?email=…`            |
| `leave`     | leave the page your own way. Without it, return by `?redirect=`, as in `useSignInReturn`             |

**`devLogins`: only `import.meta.dev ? ['dev@example.com'] : []`**: there are no buttons in the prod build, but without this condition the list itself goes into it, addresses included.

Slots: `logo` instead of the name, `backdrop` instead of the background glow, `footer` at the bottom of the page.

- The sixth digit submits the code by itself. After a wrong code the cells are empty, with the cursor in the first one; after a dropped connection the code stays in place.
- The reason for a refusal is shown under the field with `role="alert"`. A toast about it is no longer needed.
- **macOS Mail offers the code right away:** the cursor moves into the cells within the press of «Получить код»; a cursor placed later by a script does not count for it.
  If the email was delayed or the suggestion was closed, a click on any empty spot brings it back.
- The address of the last person who signed in is filled in (`localStorage`, `nuxt-stack:last-email`) and selected: another person types over it. On a shared computer
  it is visible to the next person. The field is named to the password manager as the login (`autocomplete="username"`).
- **The tab was unloaded while the person was in their mail** (phones do this) — the form opens straight at code entry: for ten minutes after sending it
  remembers the address (`localStorage`, `nuxt-stack:sent-code`). Sign-in and «Другой email» forget it. A test that requested a code and opened the page
  again will see the cells.
- While the person is looking for the email, the form fetches the code of the page they will return to: after the last digit it opens immediately.
- The cells are on the page already while the code is being requested, only transparent. A test that cares about the step must wait for the words «Код отправлен».
- A guest waits for JavaScript to see the form. To have it arrive as ready HTML, use [`stack.openPages`](open-pages.md).
- The page takes up the screen itself and scrolls. A layout with `overflow: hidden` would clip it on a short screen, hence `layout: false`.

## The email — `/mail/code-letter`

```ts
import { codeLetter } from '@mttzzz/nuxt-stack/mail/code-letter'

const brand = { name: 'my-app.example.com', url: 'https://my-app.example.com', colors: ['#c084fc', '#fb923c'] } as const

const { subject, html, text } = codeLetter({ code: otp, brand })
await mailer.send({ from, to: email, subject, html, text })
```

- `colors` are the primary and the secondary: the secondary one colors the dots of the name and the first half of the code. The card is dark, and both must be readable on it; its color is `brand.card`.
- `expiresInSeconds` must be set to the same value as `expiresIn` of `emailOTP`; 300 by default. The email does not know the lifetime by itself.
- For a code with another purpose: `title`, `subject`, `unasked`: `title: 'Код для смены адреса'`.
- `language` is the person's language, `en` or `es-MX`: English, Russian and Spanish. Without it the letter is in the portal's own ([docs/languages.md](languages.md)).
- `previewCode: false` removes the code from the preview line: otherwise it is visible in the notification on a locked screen.

## What responds to the outside — `portal()`

A tab calls four to six Better Auth endpoints, while Better Auth with plugins responds on about fifty: it serves tokens of other people's sessions and modifies user records, bypassing your rules.
A new version brings more. With the `portal()` plugin, only what is named responds to the outside:

```ts
// server/utils/auth.ts
import { portal, rethrowSessionReadFailure } from '@mttzzz/nuxt-stack/better-auth'
import { admin, createAccessControl, customSession, emailOTP } from 'better-auth/plugins'

const ac = createAccessControl({ user: ['impersonate', 'impersonate-admins'] })

export const auth = betterAuth({
  // logger, baseURL, database, cookie, session — yours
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

- Sign-in is open as it is: `/get-session`, `/sign-out`, `/email-otp/send-verification-otp`, `/sign-in/email-otp`. Name everything else the tab calls in
  `open`; `:name` in an entry is any single path segment.
- Everything else is a 404 without a body, and an endpoint of a new plugin or a new version will not open by itself. This does not hinder server-side `auth.api.*` calls.
- **Answers over HTTP carry no session token.** `/get-session`, the sign-in and impersonation answer without `session.token` and `token`: the
  cookie is `HttpOnly` so that a script of the page cannot read that value. The client's types still promise the field, in the tab it is
  `undefined`. `auth.api.*` keeps it. A list of sessions named in `open` comes without tokens too: end sessions by `id`
  ([docs/sessions.md](sessions.md)).
- **`/get-session` takes no session cookie away.** When a visit («enter as») ends, open tabs ask who they are with its cookie, and an answer that comes after the
  administrator has his own one back would erase it: he would land on the sign-in page. A dead cookie opens nothing, the next sign-in replaces it, `/sign-out` takes it away as before.
  Without `portal()` do the same in `hooks.after` of your `betterAuth`: drop `Set-Cookie` of an empty `session_token` from `ctx.context.responseHeaders`.
- **A visit with nobody to return to ends.** When the administrator has signed out on another device meanwhile, or is gone, `/admin/stop-impersonating` of Better Auth
  answers 500 for ever; here the visit is over then, and the answer is 401. Without `portal()` give `hooks.before` of your `betterAuth` the same:
  `const over = await endLostVisit(ctx); if (over) return over`.
- **Name your own roles to the `admin` plugin:** by itself it knows only `user` and `admin`, and would refuse a super-admin in sign-in "as". `impersonate-admins` allows signing in as those who are in
  `adminRoles`. For finer control, see the [people rule](people.md#signing-in-as-another-person).
- Inside are the [limit on emails per address](#email-limit-per-address) (`codeQuota`), the [refusal to a stranger](#unknown-address) (`unknownEmail`) and the client address behind
  a gateway. Remove `disabledPaths`, `clientAddressOptions`, `createCodeQuota` and `refuseUnknownEmail` from the config. Your own `advanced.ipAddress` takes precedence.
- **Must go first in `plugins`**: a plugin placed before it would respond by itself. If it is out of place, Better Auth will not start.
- The project's `hooks.before` hook runs earlier, and its refusal does not use up the limit. Correct the address in place, `ctx.body.email = …`: neither the limit nor the refusal to a stranger will learn of one substituted via
  `return { context }`.
- Keep `logger` as a line of the config: Better Auth creates its log before the plugins.
- A closed endpoint called by your own page is a `warn`, with its own issue for each: it was forgotten in `open`. Scanners, checks and other people's programs get a line in
  the log. To do something of your own instead: `onClosed: (path) => …`.

A typo in `open` is visible only in prod, so guard the list with a test. `openPaths` fails on an entry that opens nothing, and when the connection
of an app would be missing something:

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

### An external app connects to the portal

With an OAuth provider (`mcp()`, `oauthProvider()`), the addresses are not called by a tab, and you cannot find them from the code of the pages. A closed one breaks the connection:

| In `open`                                          | Who calls                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/.well-known/oauth-protected-resource/mcp`        | the app: who grants access; the tail is the path of your resource                           |
| `/.well-known/oauth-authorization-server/api/auth` | the app: the sign-in and token addresses; the tail is the Better Auth path                  |
| `/oauth2/authorize`                                | the browser of the person the app brought                                                   |
| `/oauth2/consent`                                  | your consent page                                                                           |
| `/oauth2/token`                                    | the app: the token and its renewal                                                          |
| `/oauth2/revoke`                                   | the app: the person disconnected it; if closed, the access stays alive                      |
| `/jwks`                                            | whoever verifies the signature over HTTP                                                    |
| `/error`                                           | the browser: a refusal that cannot be returned to the app; not everyone needs it, see below |

- **`/jwks` is most often called by the portal itself**: if `jwksUrl` is set for `requireMcpAuth`, no request to the resource will pass without this endpoint. If it is not set,
  the keys are taken in-process, and the endpoint does not have to be opened.
- **`/error`**: if you do not open it, set `onAPIError: { errorURL }`. Otherwise a person brought by an unknown app will see an empty page.
- The `/.well-known/…` documents are served by plugins, not endpoints: write the address in full, without `:name`.
- `/oauth2/register` — only if apps register themselves. The `/token` of the `jwt` plugin exchanges the tab's session for a JWT signed with the same key:
  do not open it.
- Before switching over, check the list against the gateway log: what is actually called under `/api/auth` and `/.well-known`.

## Email limit per address

The Better Auth limiter counts requests from one IP: from many IPs someone else's mailbox can be flooded with emails from your domain. `portal()` enforces the limit itself: 10
emails per hour and 30 per day; your own: `portal({ codeQuota: { perHour, perDay } })`.

- Over the limit: 429 `CODE_QUOTA_EXCEEDED` with `Retry-After`: the form shows the reason and how long to wait.
- The counter is in the pod's memory: with several pods each has its own limit, and after a rollout it starts over. If you need one shared by all pods, keep it in Redis,
  `codeQuota: { redis: { client: () => redis, prefix: 'my-app' } }`, or in the database, `codeQuota: { db }`: then the migrator needs the
  `codeQuotaSchema()` step from `/better-auth/migrate`. **If the pods do not connect under the migrator's role, `{ appRole: 'my_app' }` is mandatory**: without rights on the table there is no limit,
  all emails are sent, and only a `warn` in the log says so.
- If the storage does not respond, the email is sent without a limit. If you forgot the migrator step, the same happens, but with a `warn` in the log and Sentry.
- The downside: whoever knows an address can use up its limit and block new codes to it for an hour. This does not affect those already signed in, and a code already sent
  stays valid.
- The limit does not belong in `sendVerificationOTP` itself: Better Auth only logs an exception thrown from there and responds 200.

Without `portal()`: in your own hook, with the same settings:

```ts
import { createCodeQuota, refuseUnknownEmail } from '@mttzzz/nuxt-stack/better-auth'

const codeQuota = createCodeQuota()

betterAuth({
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      await codeQuota(ctx)
      await refuseUnknownEmail(ctx)
      // the rest is yours
    }),
  },
})
```

## Unknown address

With `disableSignUp: true` Better Auth sends no email to an address that is not in the database, but responds with success. The form promises a code, and a person with a typo in the address looks for
it in the Spam folder. `portal()` (and without it `refuseUnknownEmail`) responds 403 `EMAIL_NOT_ALLOWED` with a message, and the form shows it under the field.

- A blocked user (`banned` of the `admin` plugin, the ban's expiry is taken into account) gets 403 `BANNED_USER` immediately, not after entering the code.
- **The refusal reveals whether the address exists in the portal.** Where that is a secret (an admin panel), use `unknownEmail: 'allow'`, and warn in `codeHint`: «Письмо придёт, если этот
  адрес есть в списке». The same when sign-up is open.
- If the access list is not in the people table, you need your own check in `hooks.before`: `throw ctx.error('FORBIDDEN', { code: 'EMAIL_NOT_ALLOWED', message: '…' })`.
- A line with the address's domain stays in the log: the typo is most often in it.
- Do not set `logger.level` in `betterAuth`: with it Better Auth also prints every refusal itself, as an error, and a typo ends up in Sentry. The default is
  the same `warn`. The `authLog` guard enforces this.

## Your own form — `/sign-in`

A Better Auth refusal without exceptions, and the state of a two-step form: address and code. The package shows nothing and does not call Better Auth itself:
`send` and `verify` are calls of your client, `error` is a ready-made text, Russian or, with `@nuxtjs/i18n`, in the language of the page at that moment.

```vue
<!-- app/pages/auth/signin.vue -->
<script setup lang="ts">
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'
import { useOtpSignIn } from '@mttzzz/nuxt-stack/sign-in'

definePageMeta({ access: 'public' })

/* The navigation needs the form's `busy`, and the form needs the navigation: it is assigned right after. */
let openTarget: () => Promise<void>
const { step, email, code, digits, busy, cooldown, error, isCodeRejected, submitEmail, submitCode, resend, back } =
  useOtpSignIn({
    send: (address, options) => authClient.emailOtp.sendVerificationOtp({ email: address, type: 'sign-in' }, options),
    verify: (address, otp, options) => authClient.signIn.emailOtp({ email: address, otp }, options),
    onSignedIn: () => openTarget(),
  })
openTarget = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })

/* The rejected code is erased: put the cursor in the first cell, but not before the form finishes submitting: until then `UForm` keeps the cells disabled. */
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

The client needs `emailOTPClient()`. `UAuthForm` will not do: it keeps the values itself, and `email` and `code` cannot be connected to it.

- The cells must be `type="number"` with `v-model="digits"`. Without `type` a phone opens the letter keyboard, and a space from a pasted «012 340» takes up a cell, and with
  `@complete` a wrong code is sent. `digits` is the same code as numbers, the leading zero is intact; `code` is as strings, for your own cells.
- Here the browser checks the address (`type="email"`, `required`). If you give `UForm` your own schema, add `novalidate` to it: otherwise an invalid address is stopped by
  the browser's tooltip in the browser's language, and the schema's messages are never reached.
- **Pass `options` to the client as the second argument**: the pause duration is taken from the response (`X-Retry-After`, `Retry-After`), and the client's result
  has no headers.
- macOS and Safari show the suggestion with the code from Mail to a field the person has entered themselves. With `autofocus` after the server response, as here, it needs a
  click outside and back; `/sign-in/form` does without it.
- `onSignedIn` is called after the response. Do not redirect the user from inside `onSuccess`: Better Auth re-reads the session only after it.
- After a successful code `busy` stays `true` while the browser is leaving. At the OAuth step (`?sig=…`) `openTarget()` does nothing: the server response
  leads further.
- The code is erased and `isCodeRejected` lights up only when the server has rejected it (4xx, except 429). After a dropped connection, a timeout and a 5xx the code stays, and
  «Войти» sends it again.
- `isEmailRejected` is the same for the address: 4xx, except 429. Color the field by it, not by `error`: a dropped connection and the limit do not concern the address.
- The address is converted to lowercase on input and survives going "back". At the code step `email` is the one the code was sent to (the field could have been edited while it
  was being sent), and it does not change.
- `cooldown` is the seconds until a resend to this address, each address has its own: 60 by default, `cooldownSeconds: 0` turns it off, together with
  the server one. While it is running, `submitEmail` with the same address opens code entry without a new request. The server pause can also be a day long: make the
  label for such a duration yourself.
- Your own wording: `describe: (failure, step) => …`; `step` is what failed: `'email'` (the code request, including a repeated one) or `'code'`; `undefined` means
  the package's wording. `failure.code`, `failure.status`, `failure.data` is the refusal body.
- For other client calls there is `authCall`: `const { data, failure } = await authCall(() => authClient.signOut())`. It does not throw: anything
  the client throws is `failure.kind === 'network'`, `{ error }` is a `failure` with `status`, `code` and the body.
- We recommend `emailOTP({ resendStrategy: 'reuse' })`: a repeated request sends the same code, and the first email does not stop working. The attempt counter is not
  reset; with `storeOTP: 'hashed'` the setting has no effect.
