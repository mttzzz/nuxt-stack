/* A portal with the page parts of `/voice`: the project keeps the routes, headers and titles. The API is answered by the test. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: true } },
  colorMode: { preference: 'system', fallback: 'light' },
  nitro: { preset: 'bun' },
  stack: { sentry: false, voice: { news: 'changelog' } },
})
