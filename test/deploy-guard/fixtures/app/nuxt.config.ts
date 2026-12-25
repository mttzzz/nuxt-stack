import { setupDeployGuard } from '../../../../src/deploy-guard/setup.ts'

/* One app in several builds. Each has its own directory: the test files build them concurrently. The server gets
   the CDN and bucket URLs at startup; the watchdog threshold is small so that a test can wait for it. */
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
  /* The menu downloads nothing by itself: the scenarios need a page whose chunk has not been loaded yet. */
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
    /* Nuxt prefetch hints request a lazy chunk at any time, but the scenarios need one the tab does not have yet. */
    'build:manifest'(manifest) {
      for (const file of Object.values(manifest)) file.prefetch = false
    },
  },
  devtools: { enabled: false },
  telemetry: false,
})
