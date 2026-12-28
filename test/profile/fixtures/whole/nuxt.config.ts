/* A portal with the whole profile on a real server: Better Auth on Postgres, pictures, the chat with its storage and Telegram
   (whole.test.ts). Built as a copy in a temporary directory with the package in node_modules, as at a consumer's. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  /* The portals are single-page; `/rendered` shows what the server makes of the same page. */
  ssr: true,
  routeRules: { '/**': { ssr: false }, '/rendered': { ssr: true } },
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: true } },
  colorMode: { preference: 'light', fallback: 'light' },
  nitro: { preset: 'bun' },
  /* A mismatch of the server's page and the tab's is named, not only counted. */
  vite: { define: { __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true' } },
  stack: {
    sentry: false,
    deployGuard: false,
    profile: true,
    avatars: true,
    /* «Поддержка» is somebody else here. */
    voice: { news: 'changelog', chat: { title: 'Чат с разработчиками', write: 'Написать разработчикам' } },
    telegram: true,
  },
})
