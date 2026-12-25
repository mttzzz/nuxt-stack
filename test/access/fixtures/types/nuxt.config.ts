/* A project where only types are checked: `nuxt prepare` and `bun check` (test/access/types.test.ts).
   It is not built: next to the correct code lies incorrect code, under `@ts-expect-error`. */
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, access: { publicPages: ['/'] } },
})
