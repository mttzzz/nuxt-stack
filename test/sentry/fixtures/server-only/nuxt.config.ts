/* A site that the server renders and that sends the browser no scripts at all:
   only the server sends events. */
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
      client: false,
    },
    deployGuard: false,
    version: false,
  },
})
