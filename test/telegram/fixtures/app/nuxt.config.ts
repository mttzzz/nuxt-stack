/* A project where people connect their Telegram. Built as a copy in a temporary directory with the package in node_modules
   (link-app.test.ts), as at a consumer's. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, deployGuard: false, telegram: true },
})
