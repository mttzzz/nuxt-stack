/* A portal behind sign-in with two public pages: the server renders one, the other is prerendered at build
   time. It is built as a copy in a temporary directory with the package in node_modules
   (test/cli/helpers/site.ts). */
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
  /* The rollout sets the value, at server startup. */
  runtimeConfig: { public: { region: '' } },
  stack: {
    access: true,
    headers: { frameAncestors: ["'self'", 'https://client.example.com'] },
    sentry: { dsn: process.env.FIXTURE_DSN!, org: 'example-org', project: 'fixture' },
  },
  /* The site says nothing anywhere about the `/terms` page. */
  $production: { stack: { search: ['/about'] } },
})
