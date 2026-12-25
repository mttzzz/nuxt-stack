/* Портал за входом с двумя открытыми страницами: одну рисует сервер, другая готова со сборки. Собирается копией во временном каталоге с
   пакетом в node_modules (test/cli/helpers/site.ts). */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false },
  routeRules: {
    '/**': { ssr: false },
    '/about': { ssr: true },
    '/terms': { ssr: true, prerender: true },
    '/about-us': { redirect: '/about' },
    '/former/**': { redirect: { to: '/terms', status: 301 } },
  },
  nitro: { preset: 'bun' },
  /* Значение задаёт выкатка, при запуске сервера. */
  runtimeConfig: { public: { region: '' } },
  stack: {
    access: true,
    headers: { frameAncestors: ["'self'", 'https://client.example.com'] },
    sentry: { dsn: process.env.FIXTURE_DSN!, org: 'example-org', project: 'fixture' },
  },
  /* О странице `/terms` сайт не говорит нигде. */
  $production: { stack: { search: ['/about'] } },
})
