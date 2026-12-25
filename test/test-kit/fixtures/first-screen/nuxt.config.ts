import { randomText } from './random-text.ts'

/* Портал в миниатюре. До первого экрана на нём есть всё, что замер обязан увидеть: сессия, данные, значки, которые код просит сам, шрифт. И
   всё, чего видеть не должен: `prefetch`, трекер ошибок в простое, отчёты. */
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  css: ['~/assets/main.css'],
  /* Поломка сборки: графики одной страницы попали в общий чанк. */
  plugins: process.env.FIXTURE_SHARED_CHART === '1' ? ['~/shared-chart.ts'] : [],
  /* Поломки, для которых сборка не нужна. */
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
