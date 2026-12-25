import { randomText } from './random-text.ts'

/* A portal in miniature. Before the first screen it has everything the measurement must see: a session, data, icons that the code requests
   itself, a font. And everything it must not see: `prefetch`, an error tracker at idle time, reports. */
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  css: ['~/assets/main.css'],
  /* Build breakage: one page's charts ended up in the shared chunk. */
  plugins: process.env.FIXTURE_SHARED_CHART === '1' ? ['~/shared-chart.ts'] : [],
  /* Breakages that need no build. */
  runtimeConfig: { public: { moreIcons: false, oneMoreStep: false } },
  nitro: { preset: 'bun', compressPublicAssets: true },
  vite: {
    plugins: [
      {
        name: 'weight',
        resolveId: (id: string) => (id.startsWith('weight:') ? `\0${id}` : undefined),
        load(id: string) {
          const { name = '', kb } = /^\0weight:(?<name>\w+):(?<kb>\d+)$/u.exec(id)?.groups ?? {}
          return kb === undefined ? undefined : `export default ${JSON.stringify(randomText(name, Number(kb)))}`
        },
      },
    ],
  },
})
