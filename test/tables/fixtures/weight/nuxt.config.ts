/* One page with a table, twice: by the package, and with `WITHOUT_STACK=1` by Nuxt UI alone, in a project that has no package. `WEIGHT_PAGE`: which
   one; a neighbour would share its code out in another way. */
const isPlain = process.env.WITHOUT_STACK === '1'

export default defineNuxtConfig({
  modules: isPlain ? ['@nuxt/ui'] : ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ignore: ['own', 'plain', 'own-form', 'plain-form', 'own-sign', 'plain-sign']
    .filter((page) => page !== process.env.WEIGHT_PAGE)
    .map((page) => `app/pages/${page}.vue`),
  ui: { fonts: false, experimental: { componentDetection: true } },
  nitro: { preset: 'bun' },
  ...(!isPlain && { stack: { sentry: false } }),
})
