/* Проект на Nuxt UI со списком пакета. Ни классов пакета, ни того, что он берёт из Nuxt UI, проект нигде не называет: ни `@source`, ни имён
   в `componentDetection`. `PLAIN=1` — сборка без него (в стилях темы всех компонентов) и с предупреждениями Vue: в прод-сборке их нет. */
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
