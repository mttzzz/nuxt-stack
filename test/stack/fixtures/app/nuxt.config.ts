export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  runtimeConfig: { apiToken: process.env.NUXT_API_TOKEN },
  nitro: { preset: 'bun', imports: { autoImport: false } },
  stack: { sentry: false },
})
