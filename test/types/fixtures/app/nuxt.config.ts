export default defineNuxtConfig({
  /* `/tables/sortable-header` берёт `UButton` из `#components` — есть он только у проекта на Nuxt UI. */
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  ui: { fonts: false },
  /* Включено всё: ручки пакета попадают в типы маршрутов проекта, и их импорты обязаны разрешаться и там. */
  stack: {
    sentry: {
      dsn: 'https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/1',
      org: 'my-org',
      project: 'my-app',
    },
    access: true,
    search: false,
    server: { websocket: { path: '/api/ws', maxFrameBytes: 65_536, backpressureLimitBytes: 1_048_576 } },
  },
})
