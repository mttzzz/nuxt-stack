/* Проект с настоящим Better Auth на Postgres. Собирается копией во временном каталоге с пакетом в node_modules (app.test.ts). */
import { fileURLToPath } from 'node:url'

const { FIXTURE_DSN, FIXTURE_DENIED_REDIRECT: deniedRedirect, FIXTURE_SSR } = process.env

export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  /* Обычно весь проект — SPA; с `FIXTURE_SSR` одну страницу рендерит и сервер. */
  ssr: FIXTURE_SSR === '1',
  ...(FIXTURE_SSR === '1' && { routeRules: { '/**': { ssr: false }, '/reports': { ssr: true } } }),
  devtools: { enabled: false },
  nitro: { preset: 'bun' },
  stack: {
    sentry: { dsn: FIXTURE_DSN!, org: 'example-org', project: 'fixture' },
    access: { publicPages: ['/docs'], ...(deniedRedirect && { deniedRedirect }) },
  },
  hooks: {
    /* Страница «модуля»: `definePageMeta` ей поставить негде. */
    'pages:extend': (pages) => {
      const file = fileURLToPath(new URL('./app/module-pages/docs.vue', import.meta.url))
      pages.push({ name: 'docs', path: '/docs/:pathMatch(.*)*', file })
    },
  },
})
