/* Проект, в котором проверяются только типы: `nuxt prepare` и `bun check` (test/access/types.test.ts). Не собирается: рядом с верным
   кодом лежит неверный, под `@ts-expect-error`. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, access: { publicPages: ['/'] } },
})
