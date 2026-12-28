/* A portal whose pages say what they are made of, and some of them lie. The lies are named in `live.test.ts`. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  app: { head: { htmlAttrs: { lang: 'ru' }, title: 'Заявки' } },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false, access: true, realtime: true },
})
