/* Built from a copy in a temp directory with the package in node_modules (app.test.ts). SSR is on: its `$fetch` is checked too. */
export default defineNuxtConfig({
  modules: ['./build-modules/break-fetch.ts', './build-modules/fetch-retry.ts'],
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
})
