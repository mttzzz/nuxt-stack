/* A Nuxt UI project with the package's list. The project names neither the package's classes nor what
   the package uses from Nuxt UI anywhere: no `@source`, no names in `componentDetection`.
   `PLAIN=1` is a build without it (theme styles of all components) and with Vue warnings:
   a production build has none. */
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
