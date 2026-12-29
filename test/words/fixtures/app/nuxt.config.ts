/* A portal that speaks several languages. `FIXTURE_LANGUAGES` lists them, empty: the same portal without the module. `FIXTURE_OPEN`: the server
   draws the sign-in. `FIXTURE_DETECT`: how the module looks for the language of a person. The package goes before the module: the order in `modules` must not matter. */
const { FIXTURE_LANGUAGES: listed = 'en,ru,es', FIXTURE_OPEN: isOpen, FIXTURE_DETECT: detect } = process.env
const LOCALES = [
  { code: 'en', language: 'en-US', file: 'en.json' },
  { code: 'ru', language: 'ru-RU', file: 'ru.json' },
  { code: 'es', language: 'es-MX', file: 'es.json' },
  { code: 'gb', language: 'en-GB', file: 'gb.json' },
  /* The package has no words in it. */
  { code: 'de', language: 'de-DE', file: 'de.json' },
]
const locales = LOCALES.filter(({ code }) => listed.split(',').includes(code))

export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack', ...(locales.length > 0 ? ['@nuxtjs/i18n'] : [])],
  compatibilityDate: '2026-12-01',
  future: { compatibilityVersion: 5 },
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false },
  colorMode: { preference: 'light', fallback: 'light' },
  nitro: { preset: 'bun' },
  /* A mismatch of the server's page and the tab's is named, not only counted. */
  vite: { define: { __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true' } },
  stack: {
    sentry: false,
    access: { earlySession: false },
    server: { bodyLimitsMb: { '/api/refuse': 1 } },
    ...(isOpen && { openPages: { '/auth/signin': 'form' } }),
  },
  ...(locales.length > 0 && {
    i18n: {
      strategy: 'no_prefix',
      defaultLocale: locales[0]!.code,
      locales,
      ...(detect && { detectBrowserLanguage: JSON.parse(detect) }),
    },
  }),
})
