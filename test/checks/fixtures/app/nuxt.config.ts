/* Проект с вопросами к данным по расписанию. Собирается копией во временном каталоге с пакетом в node_modules (app.test.ts) — как у
   потребителя. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: {
    sentry: { dsn: process.env.FIXTURE_DSN!, org: 'example-org', project: 'fixture', client: false },
    deployGuard: false,
  },
})
