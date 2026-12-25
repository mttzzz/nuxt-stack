/* A portal as portals are written: the Nuxt UI shell; sign-in, session and query client from the package; a table, a form, a modal.
   The deliberate defects are named in `cli.test.ts`. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: { head: { htmlAttrs: { lang: 'ru' }, bodyAttrs: { class: 'overflow-x-hidden' }, title: 'Заказы' } },
  ui: { fonts: false },
  nitro: { preset: 'bun' },
  stack: { sentry: false, search: false },
})
