export default defineNuxtConfig({
  /* `/tables/sortable-header` gets `UButton` from `#components` — only a Nuxt UI project has it. */
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  ui: { fonts: false },
  /* Everything is enabled: the package's endpoints get into the project's route types, and their imports must resolve there too. */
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
