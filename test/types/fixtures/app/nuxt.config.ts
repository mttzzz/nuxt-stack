export default defineNuxtConfig({
  /* `/tables/sortable-header` берёт `UButton` из `#components` — есть он только у проекта на Nuxt UI. */
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  ui: { fonts: false },
  stack: { sentry: false, access: true },
})
