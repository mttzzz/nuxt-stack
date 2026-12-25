/* A portal behind sign-in: the card without scripts, sign-in as ready HTML, the browser draws the rest.
   It is built as a copy in a temporary directory with the package in node_modules
   (test/open-pages/app.test.ts). `FIXTURE_CLOSED` is the same portal without `openPages`: everything else
   is compared with it. */
const { FIXTURE_CLOSED } = process.env

export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack', './modules/foreign.ts'],
  compatibilityDate: '2026-12-01',
  future: { compatibilityVersion: 5 },
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false },
  /* With `early404` an unknown URL is a real error on the server, not the shell. */
  experimental: { viewTransition: true, early404: true },
  /* Otherwise Vue does not name an attribute mismatch in a production build. */
  vite: { define: { __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true' } },
  /* How the server rendering of the sign-in is broken; `NUXT_TROUBLE` sets it at startup. */
  runtimeConfig: { trouble: '' },
  app: {
    head: {
      htmlAttrs: { lang: 'ru' },
      link: [
        { rel: 'manifest', href: '/site.webmanifest' },
        { rel: 'icon', href: 'data:,' },
      ],
      script: [{ src: '/foreign.js?from=head' }],
    },
  },
  stack: {
    sentry: false,
    access: { publicPages: ['/help'] },
    ...(!FIXTURE_CLOSED && { openPages: { '/cards/**': 'document', '/auth/signin': 'form' } }),
  },
})
