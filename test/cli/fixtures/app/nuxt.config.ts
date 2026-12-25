export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  experimental: { typedPages: true },
  runtimeConfig: { mailFrom: process.env.MAIL_FROM },
  stack: { sentry: false },
})
