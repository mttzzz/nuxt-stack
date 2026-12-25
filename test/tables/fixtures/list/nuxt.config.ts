/* A Nuxt UI project with the package's list. It names neither the package's classes nor what the package takes from Nuxt UI: no `@source`, no
   names in `componentDetection`. `PLAIN=1` builds without it (every theme is in the styles) and with Vue's warnings: production has none. */
const isPlain = process.env.PLAIN === '1'

export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: !isPlain } },
  colorMode: { preference: 'system', fallback: 'light' },
  nitro: { preset: 'bun' },
  stack: { sentry: false },
  ...(isPlain && { vite: { mode: 'development' } }),
})
