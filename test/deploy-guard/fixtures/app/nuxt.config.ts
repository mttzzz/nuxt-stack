import { setupDeployGuard } from '../../../../src/deploy-guard/setup.ts'

/* Одна прод-сборка на все браузерные сценарии. CDN задаёт рантайм (`NUXT_APP_CDN_URL`), порог сторожа — маленький, чтобы тест его дождался. */
export default defineNuxtConfig({
  modules: [
    (_options, nuxt) => {
      setupDeployGuard(
        { loadTimeoutMs: 3000, theme: { dark: { bg: '#0b1220' } }, immutablePrefixes: ['/_nuxt/', '/files/'] },
        nuxt,
      )
    },
  ],
  ssr: false,
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  nitro: { preset: 'bun' },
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
