/* Портал, каким его пишут: каркас Nuxt UI, вход, сессия и клиент запросов из пакета, таблица, форма, окно. Нарочные поломки названы в
   `cli.test.ts`. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: { head: { htmlAttrs: { lang: 'ru' }, bodyAttrs: { class: 'overflow-x-hidden' }, title: 'Заказы' } },
  ui: { fonts: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false },
})
