import { setupDeployGuard } from '../../../../src/deploy-guard/setup.ts'

/* Одно приложение в нескольких сборках. У каждой свой каталог: файлы тестов собирают их одновременно. Адреса CDN и бакета сервер получает
   при запуске, порог сторожа — маленький, чтобы тест его дождался. */
const {
  FIXTURE_BUILD: build = 'plain',
  FIXTURE_OLD_CHUNKS: oldChunksFrom,
  FIXTURE_LAYER: layer,
  FIXTURE_BLANK: isBlank,
} = process.env

export default defineNuxtConfig({
  extends: layer ? [layer] : [],
  ...(isBlank && { spaLoadingTemplate: false }),
  modules: [
    (_options, nuxt) => {
      setupDeployGuard(
        {
          loadTimeoutMs: 3000,
          theme: {
            light: { accent: 'var(--example-accent, #0067b9)' },
            dark: { bg: '#0b1220' },
            font: 'Example Sans',
          },
          immutablePrefixes: ['/_nuxt/', '/files/'],
          oldChunksFrom,
        },
        nuxt,
      )
    },
  ],
  ssr: false,
  /* Меню само ничего не качает: сценариям нужна страница, чей чанк ещё не грузили. */
  experimental: { defaults: { nuxtLink: { prefetchOn: { interaction: true, visibility: false } } } },
  buildDir: `.nuxt/${build}`,
  compatibilityDate: '2026-12-01',
  future: { compatibilityVersion: 5 },
  css: ['~/assets/main.css'],
  nitro: {
    preset: 'bun',
    output: { dir: `.output/${build}` },
    compressPublicAssets: { brotli: true, gzip: true },
    publicAssets: [{ baseURL: '_fonts', dir: 'fonts', maxAge: 31_536_000 }],
  },
  routeRules: { '/api/by-rule': { headers: { 'cache-control': 'private, max-age=60' } } },
  hooks: {
    /* Подсказки предзагрузки Nuxt запрашивают ленивый чанк когда угодно, а сценариям нужен тот, которого во вкладке ещё нет. */
    'build:manifest'(manifest) {
      for (const file of Object.values(manifest)) file.prefetch = false
    },
  },
  devtools: { enabled: false },
  telemetry: false,
})
