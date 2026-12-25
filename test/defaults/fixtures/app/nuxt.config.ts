/* Not a single factory setting: the package sets them. `config` is what the "project" sets in a separate run. */
const { server, config } = JSON.parse(process.env.FIXTURE ?? '{}')

export default defineNuxtConfig({
  /* The icon module goes before the package: its `setup` would already have run by the package's `setup`. */
  modules: ['@nuxt/icon', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  stack: { sentry: false, server },
  ...config,
})
