/* A project with a real Better Auth on Postgres. Built as a copy in a temporary directory with the package
   in node_modules (app.test.ts). */
import { fileURLToPath } from 'node:url'

const { FIXTURE_DSN, FIXTURE_DENIED_REDIRECT: deniedRedirect, FIXTURE_SSR } = process.env

export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  /* Normally the whole project is an SPA; with `FIXTURE_SSR` the server also renders one page. */
  ssr: FIXTURE_SSR === '1',
  ...(FIXTURE_SSR === '1' && { routeRules: { '/**': { ssr: false }, '/reports': { ssr: true } } }),
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: {
    sentry: { dsn: FIXTURE_DSN!, org: 'example-org', project: 'fixture' },
    access: { publicPages: ['/docs'], ...(deniedRedirect && { deniedRedirect }) },
  },
  hooks: {
    /* A "module" page: there is nowhere to put `definePageMeta` for it. */
    'pages:extend': (pages) => {
      const file = fileURLToPath(new URL('./app/module-pages/docs.vue', import.meta.url))
      pages.push({ name: 'docs', path: '/docs/:pathMatch(.*)*', file })
    },
  },
})
