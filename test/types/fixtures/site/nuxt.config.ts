export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  stack: { sentry: false, search: true },
})
