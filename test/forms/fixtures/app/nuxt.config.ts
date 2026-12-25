/* A Nuxt UI project with an edit form: it gets the dispute row from the package and configures nothing about it. */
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
