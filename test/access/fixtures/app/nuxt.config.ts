/* Проект с настоящим Better Auth на Postgres. Собирается копией во временном каталоге с пакетом в node_modules (app.test.ts). */
const { FIXTURE_DSN, FIXTURE_DENIED_REDIRECT: deniedRedirect, FIXTURE_SSR } = process.env

export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  /* Обычно весь проект — SPA; с `FIXTURE_SSR` одну страницу рендерит и сервер. */
  ssr: FIXTURE_SSR === '1',
  ...(FIXTURE_SSR === '1' && { routeRules: { '/**': { ssr: false }, '/reports': { ssr: true } } }),
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: {
    sentry: { dsn: FIXTURE_DSN!, org: 'example-org', project: 'fixture' },
    access: deniedRedirect ? { deniedRedirect } : true,
  },
})
