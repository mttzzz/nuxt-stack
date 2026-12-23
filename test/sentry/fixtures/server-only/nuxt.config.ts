/* Сайт, который рисует сервер и который не шлёт браузеру ни одного скрипта: события шлёт только сервер, `@sentry/vue` не установлен. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: true,
  devtools: { enabled: false },
  features: { noScripts: true, inlineStyles: true },
  nitro: { preset: 'bun' },
  stack: {
    sentry: {
      dsn: process.env.FIXTURE_DSN!,
      org: 'example-org',
      project: 'fixture',
      client: process.env.FIXTURE_BROWSER ? {} : false,
    },
    deployGuard: false,
    version: false,
  },
})
