/* Проект на Nuxt UI и vue-query, который о полоске ничего не знает. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: ['Alert', 'Button'] } },
  nitro: { preset: 'bun' },
  stack: { sentry: false },
})
