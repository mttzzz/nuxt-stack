/* Rendered on the server as well: the key of a row is given there too. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false },
})
