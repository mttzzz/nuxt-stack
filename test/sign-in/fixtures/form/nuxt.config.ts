/* A Nuxt UI project that uses the sign-in page from the package and configures nothing for it: neither `@source` nor icons. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false },
  colorMode: { preference: 'system', fallback: 'dark' },
  nitro: { preset: 'bun' },
  stack: { sentry: false },
})
