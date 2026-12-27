/* The portal the examples of the docs are written for: what they read and call is here, the examples themselves come from the docs. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  ui: { fonts: false },
  stack: { sentry: false, search: false, access: true, profile: true },
})
