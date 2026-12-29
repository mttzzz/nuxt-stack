/* A portal whose pages are live. Built as a copy in a temporary directory with the package in node_modules (client-stand.ts). */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false, experimental: { componentDetection: ['Alert', 'Button'] } },
  nitro: { preset: 'bun' },
  /* For `client-weight.test.ts`. */
  vite: { define: { __LIVE__: JSON.stringify(!process.env.WITHOUT_REALTIME) } },
  stack: {
    sentry: false,
    access: true,
    realtime: !process.env.WITHOUT_REALTIME,
    /* As in `nuxt dev`: nobody tells of the end of the first screen. */
    ...(process.env.WITHOUT_DEPLOY_GUARD && { deployGuard: false }),
  },
})
