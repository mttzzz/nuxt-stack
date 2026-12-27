/* A portal whose page draws the rows of a profile: every kind, with writes the test can make slow, fail or hang. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: { head: { htmlAttrs: { lang: 'ru' }, title: 'my-app' } },
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false, profile: true },
})
