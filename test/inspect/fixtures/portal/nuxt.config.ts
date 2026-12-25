/* Портал, каким его пишут: каркас Nuxt UI, вход, таблица, форма, окно. Нарочных поломок в нём пять, они названы в `cli.test.ts`. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: { head: { htmlAttrs: { lang: 'ru' }, title: 'Заказы' } },
  ui: { fonts: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false },
})
