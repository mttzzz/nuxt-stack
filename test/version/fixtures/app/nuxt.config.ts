import { setupDeployGuard } from '../../../../src/deploy-guard/setup.ts'
import { setupVersion } from '../../../../src/version/setup.ts'
import { setupUnknownApi } from '../../../../src/version/unknown-api.ts'

/* Одно приложение в нескольких сборках: выкатка — это поды другой сборки. Остальные две — та же первая: `optout` с выключенным опросом
   Nuxt, `bare` без deploy guard. */
const { FIXTURE_BUILD: build = 'a' } = process.env
const release = build === 'b' ? 'b' : 'a'

export default defineNuxtConfig({
  modules: [
    (_options, nuxt) => {
      if (build !== 'bare') setupDeployGuard({ loadTimeoutMs: 0 }, nuxt)
      setupVersion(nuxt)
      setupUnknownApi(nuxt)
    },
  ],
  ssr: false,
  buildDir: `.nuxt/${build}`,
  buildId: `release-${release}`,
  compatibilityDate: '2026-12-01',
  future: { compatibilityVersion: 5 },
  experimental: build === 'optout' ? { checkOutdatedBuildInterval: false } : {},
  runtimeConfig: { public: { release } },
  /* Переходы и макеты, как у проектов: прежняя страница уходит не в тот же такт. */
  app: { pageTransition: { name: 'page', mode: 'out-in' }, layoutTransition: { name: 'layout', mode: 'out-in' } },
  css: ['~/assets/transitions.css'],
  nitro: { preset: 'bun', output: { dir: `.output/${build}` } },
  hooks: {
    /* Чанк страницы нужен тесту в минуту перехода, а не заранее. */
    'build:manifest'(manifest) {
      for (const file of Object.values(manifest)) file.prefetch = false
    },
  },
  devtools: { enabled: false },
  telemetry: false,
})
