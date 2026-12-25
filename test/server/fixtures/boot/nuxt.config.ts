/* Built as a copy in a temporary directory with the package in node_modules (test/server/boot-check.test.ts),
   as in a consumer's project. Without Sentry the project also sets its own server entry: the check must not
   depend on either one. */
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
