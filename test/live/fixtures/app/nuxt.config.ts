/* Built as a copy in a temporary directory with the package in node_modules (test/live/client.test.ts). */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: {
    sentry: false,
    deployGuard: false,
    server: { websocket: { path: '/api/ws', maxFrameBytes: 1024, backpressureLimitBytes: 262_144 } },
  },
})
