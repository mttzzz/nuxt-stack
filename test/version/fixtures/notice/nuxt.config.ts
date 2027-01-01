/* A project that has written nothing for a new version. `FIXTURE_NOTICE=false` has switched the notice off. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  stack: { sentry: false, ...(process.env.FIXTURE_NOTICE === 'false' && { version: { notice: false } }) },
})
