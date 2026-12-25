/* A project with scheduled questions to the data. It is built as a copy in a temporary directory with the
   package in node_modules (app.test.ts), the same way as in a consumer project. */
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
