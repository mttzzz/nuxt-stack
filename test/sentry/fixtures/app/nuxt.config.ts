/* Built as a copy in a temporary directory with the package in node_modules (test/sentry/helpers/app.ts), as at a consumer. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun', traceDeps: ['native-lib'] },
  stack: {
    sentry: {
      dsn: process.env.FIXTURE_DSN!,
      org: 'example-org',
      project: 'fixture',
      ignoreNetworkErrors: true,
      additionalIgnorePatterns: [/^project noise$/i],
      errorReportFilter: '~~/server/utils/error-filter',
      client: { disabledRoutes: ['/check/**'] },
    },
  },
})
