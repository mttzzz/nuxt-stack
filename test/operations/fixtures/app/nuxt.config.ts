/* A project with operation keys. Built as a copy in a temporary directory with the package in node_modules
   (app.test.ts), the way a consumer has it. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, deployGuard: false },
})
