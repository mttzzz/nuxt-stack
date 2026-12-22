/* Собирается копией во временном каталоге с пакетом в node_modules (test/sentry/helpers/app.ts) — как у потребителя. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, deployGuard: false },
})
