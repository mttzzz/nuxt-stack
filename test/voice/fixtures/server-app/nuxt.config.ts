/* A project with «что нового» and messages. Built as a copy in a temporary directory with the package in node_modules
   (server-app.test.ts), as at a consumer's. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: {
    sentry: process.env.FIXTURE_DSN
      ? { dsn: process.env.FIXTURE_DSN, org: 'example-org', project: 'my-app', client: false }
      : false,
    deployGuard: false,
    voice: { news: 'changelog' },
  },
})
