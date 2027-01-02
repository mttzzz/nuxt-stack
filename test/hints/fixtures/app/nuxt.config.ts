/* `WITHOUT_HINTS=1`: a portal that has turned them off. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false, ...(process.env.WITHOUT_HINTS === '1' && { hints: false }) },
})
