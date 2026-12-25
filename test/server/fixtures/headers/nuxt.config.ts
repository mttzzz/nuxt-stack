/* Built as a copy in a temporary directory with the package in node_modules (test/server/helpers/fixture.ts), as at a consumer. */
const { nitro, server, headers, config } = JSON.parse(process.env.FIXTURE ?? '{}')

export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  routeRules: { '/api/ruled': { headers: { 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' } } },
  nitro: { preset: 'bun', ...nitro },
  stack: { sentry: false, deployGuard: false, server, headers, search: config?.search },
})
