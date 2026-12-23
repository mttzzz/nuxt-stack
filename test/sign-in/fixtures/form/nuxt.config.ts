/* Проект на Nuxt UI, который берёт страницу входа из пакета и ничего о ней не настраивает: ни `@source`, ни иконок. */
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
