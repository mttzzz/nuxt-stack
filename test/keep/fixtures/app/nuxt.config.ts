/* A portal that has written nothing for a reload, but for the page `kept`. `FIXTURE_KEEP`: `stack.keep`,
   `FIXTURE_DEAF`: `stack.version: false`. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  stack: {
    sentry: false,
    keep: JSON.parse(process.env.FIXTURE_KEEP ?? '{}'),
    ...(process.env.FIXTURE_DEAF && { version: false as const }),
  },
})
