/* Собирается копией во временном каталоге с пакетом в node_modules (app.test.ts). Рендер на сервере включён: проверяется и его `$fetch`. */
export default defineNuxtConfig({
  modules: ['./build-modules/break-fetch.ts', './build-modules/fetch-retry.ts'],
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
})
