/* Проект на Nuxt UI со своей темой в `app/app.config.ts`. `componentDetection` оставляет Tailwind только темы найденных компонентов: классы пакета обязаны доехать
   и так. */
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
