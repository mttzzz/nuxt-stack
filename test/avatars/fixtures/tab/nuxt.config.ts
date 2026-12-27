/* A portal with the tab of `/avatars`. The server of the pictures is not here: the test answers `/api/avatars`. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: { head: { htmlAttrs: { lang: 'ru' }, title: 'my-app' } },
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false, avatars: true },
})
