/* Ни одной заводской настройки: их ставит пакет. `config` — то, что задаёт «проект» в отдельном прогоне. */
const { server, config } = JSON.parse(process.env.FIXTURE ?? '{}')

export default defineNuxtConfig({
  /* Модуль иконок — раньше пакета: его `setup` к моменту `setup` пакета уже прошёл бы. */
  modules: ['@nuxt/icon', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  stack: { sentry: false, deployGuard: false, server },
  ...config,
})
