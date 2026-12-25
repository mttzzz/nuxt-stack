/* A project on Nuxt UI with its own theme in `app/app.config.ts`. `componentDetection` leaves Tailwind only
   the themes of the detected components: the package's classes must get through even so. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css', '@mttzzz/nuxt-stack/money/byn.css'],
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  stack: { sentry: false },
})
