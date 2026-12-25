/* Портал за входом: карточка без скриптов, вход готовым HTML, остальное рисует браузер. Собирается копией во временном каталоге с пакетом
   в node_modules (test/open-pages/app.test.ts). `FIXTURE_CLOSED` — тот же портал без `openPages`: с ним сравнивается всё остальное. */
const { FIXTURE_CLOSED } = process.env

export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack', './modules/foreign.ts'],
  compatibilityDate: '2026-12-01',
  future: { compatibilityVersion: 5 },
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: { fonts: false },
  /* С `early404` неизвестный адрес — настоящая ошибка на сервере, а не оболочка. */
  experimental: { viewTransition: true, early404: true },
  /* Расхождение в атрибуте Vue в прод-сборке иначе не называет. */
  vite: { define: { __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true' } },
  /* Как сломана отрисовка входа на сервере; задаёт `NUXT_TROUBLE` при запуске. */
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
