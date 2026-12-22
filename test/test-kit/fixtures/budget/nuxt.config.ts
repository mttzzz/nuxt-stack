export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  css: ['~/assets/main.css'],
  nitro: { preset: 'bun', compressPublicAssets: true },
})
