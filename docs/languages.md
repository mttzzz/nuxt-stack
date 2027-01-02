# A portal in several languages

The package speaks Russian. In a portal with `@nuxtjs/i18n` it speaks the language of the page: English, Russian or Spanish, with no setting of ours. A portal without the module
gets the same words and the same looks as before.

What follows the language so far: `/errors`, the strip about a failed read, `/sign-in` with its form, the letter with the code, `/access`, `/tables`, `/lists`, `/forms`, `/keep`,
`/uploads`, `/people`, `/sidebar`, `/search-field`, the refusals of `/realtime`, the notices about a page that did not open and a new version, and the screens before the app starts. Profile, avatars, Telegram and voice
still speak Russian, and `/money` writes sums the Russian way.

## Start in one language

```ts
// nuxt.config.ts, with `@nuxtjs/i18n` 10.8 or later in the dependencies
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack', '@nuxtjs/i18n'],
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    locales: [{ code: 'en', language: 'en-US', file: 'en.json' }], // i18n/locales/en.json
  },
})
```

```vue
<!-- app/app.vue: the module does not name the language of the page by itself -->
<script setup lang="ts">
const { locale } = useI18n()
useHead({ htmlAttrs: { lang: locale } })
</script>

<template>
  <UApp><NuxtPage /></UApp>
</template>
```

- Write the texts of pages as `$t('orders.title')` from the first day, also with one language: the second one is then a file.
- `language` is required: times are written by it (`en-US`: 2:05 PM), and `en` or `es-MX` are matched to our words by it.
- `<UApp>` needs no `:locale`: Nuxt UI follows the module. It has one Spanish, that of Spain: weeks from Monday and a decimal comma, whatever stands in `language`. The filters of the
  package pass the exact tag; to a `UCalendar` or a `UInputNumber` of your own give `:locale="localeProperties.language"` of `useI18n()`.
- A number field takes the decimal separator of another habit: where a comma parts thousands, `2,5` is two and a half. Only before exactly three digits is it that of thousands:
  `1,234`, and `0,500` too. The same with a dot where the comma is decimal.
- Only the languages in `locales` are in the build.

## Add another

Add a line to `locales` and a file next to the first. The switch is `setLocale('es')` of `useI18n()`: the page, Nuxt UI and our words change in place, a refusal on the screen too.
The choice is kept in the cookie of the module, and a first visit takes the language of the browser. `detectBrowserLanguage: false` turns off both: the choice is forgotten on reload.

The guard `messages` keeps the files together: the keys of all languages are the same, and a key written in the code exists. The module checks neither. It reads JSON files: where
messages are also in code, in `i18n.config.ts` or in a component (`<i18n>`, `useI18n({ messages })`), it is silent about them.

A language we do not have (`de`) works for your pages. Our words in it are English, and days, numbers and the week are written its own way.

Russian has three plural forms, and the module does not know the rule. Either give it `pluralRules.ru` in `i18n/i18n.config.ts`, or count with `Intl.PluralRules` yourself.
Dates, sums and numbers: `Intl` with the language, not `$d` and `$n` with formats for each one.

## What not to use the module for

- **Its server half** (`localeDetector`, `useTranslation`). With auto-import off, as the package has it, a detector file is built and the server does not start. The server needs no
  language: it refuses with a code, and the tab has the words.
- **Letters, jobs, Telegram:** there is no page and no request. Keep the language in the person's row and pass it: `codeLetter({ code, brand, language: person.language })`. Without
  it a letter is in the default language of the portal. A script or a worker that Nuxt has not built does not know the portal: there a letter without `language` is in Russian.
- **Prefixes in the address** (`/es/orders`) have not been tried with the package: `strategy: 'no_prefix'`.

## Refusals

In a portal without the module a text in Russian is taken for ours. With the module letters prove nothing:

- **A refusal of the package** is said in the language of the page. The server sends it in the default language of the portal, for whoever reads the answer without a tab, and the
  tab knows it by the text itself. Where a text has values in it, the server names the word too, in `data.said`. During a rollout a server of a version before 3.27 does not: such
  a refusal is then shown as the server has said it. A tab that has not loaded a part does not know its texts: a refusal of `/people` on a page without `definePeoplePolicy` stays in
  the default language, and so does a file refused by its rule on a page without `/uploads/client`.
- **A text of your own** is shown when it is marked: `createAppError({ code: 'TRUCK_TAKEN', message: '…' })`, `forbiddenAppError('…')`. It is shown as the server has said it, under a
  code of ours too (`STALE_RECORD`, `UPLOAD_NOT_FOUND`). For several languages give the words to the tab by the code. The getter reads them anew at each refusal:

  ```ts
  export const failureText = createFailureText({
    codes: {
      get TRUCK_TAKEN() {
        return useNuxtApp().$i18n.t('refusals.truckTaken')
      },
    },
  })
  ```

- **An unmarked text is technical** and is not shown, in whatever language: `createError({ message: '…' })`, `throw new Error('…')` in the tab, hints of zod. The person sees the words of
  the kind of failure, or `fallback`. Only a text of the package is known without a mark.
- A refusal of Better Auth is known by its code. For a code of your own in `hooks` give the words to the form with `describe`.
- `nuxt-stack inspect` finds the same: instead of an error in English, a text of the server without a mark on the screen. It looks for the words about a failure in the language of the
  page; in one that is not English, Russian or Spanish it looks for the English ones.

## Say a word of ours your own way

In your message files, under `stack.<part>.<word>`: the parts and the words are in `src/words` of the package, one file for each language.

```json
{ "stack": { "sign-in": { "codeHint": "Nothing yet? Look in Spam", "sentTo": "The code went to {0}" } } }
```

`{0}` is the value of the word; a refusal has names, `{limitMb}`. The guard `messages` names a key the package does not have. A portal without the module, as before, uses props and dictionaries. The screens before the start and letters do not read your messages.

## Before the app starts

The loading screen, the page that did not load and the old browser have no Vue: a script in the page looks at the cookie of the module, else it is the default language. On the
very first visit they are in the default language even if the browser asks for another. `openPages: { '/auth/signin': 'form' }` is drawn once for each language, and a guest gets
the one the module will find in the tab: the cookie, the browser's languages, `fallbackLocale`, the default.

## Tests

`bun test` loads the package as it is, without a build: its words there are Russian. Compare codes and kinds in unit tests, and words in e2e.

## Adding a part (for those who change the package)

`src/words/<part>/ru.ts` holds the words, `en.ts` and `es.ts` are `satisfies typeof ru`: a missing one does not compile. `index.ts` next to them gives out the Russian ones as `say`,
and the build of a portal with languages puts all of the listed ones in its place (`src/words/setup.ts`). In code and templates:

- `say.title`, `:label="say.save"`, `{{ say.empty }}`, `say.left(minutes)`; `say.language` is the tag for `Intl`.
- Read a word where it is shown: in a template, a `computed`, a handler, a function. One read when a module loads stays in the default language.
- What the person may be shown later as a text (a refusal, a message of an error) goes through `nowSaid(text)` or `failureText`. Two such words that are the same in one language and
  differ in another cannot be told apart: a test watches.
- A word with a number takes its form from `plural` (`src/words/plural.ts`).
- Without the module `src/words/inline.ts` writes the Russian words into the code before it is compiled, or a page would carry the whole dictionary of a part. It puts an expression in
  place of an expression and leaves alone what it does not know, so a word may stand anywhere. `test/words/inline.test.ts` runs the same source both ways.
- A refusal goes into `refusals` of `errors`: the tab always has them. One with values is a function of them, thrown by `createOwnError` with `said`: the name of the word and the
  values. A text put together in the tab and kept on the screen goes through `keptSaid`.
