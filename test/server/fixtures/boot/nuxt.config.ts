/* Собирается копией во временном каталоге с пакетом в node_modules (test/server/boot-check.test.ts) — как у потребителя. Без Sentry проект
   ставит и свой вход сервера: проверка не должна зависеть ни от того, ни от другого. */
const dsn = process.env.FIXTURE_DSN

export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun', prerender: { routes: ['/api/health'] } },
  stack: {
    sentry: dsn ? { dsn, org: 'example-org', project: 'fixture', client: false } : false,
    server: dsn ? {} : false,
    deployGuard: false,
    requiredEnv: ['POSTGRES_URL', 'API_TOKEN', 'MAIL_HOST'],
  },
})
