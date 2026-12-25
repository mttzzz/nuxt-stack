import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  /* Like a component library: its own names, files in node_modules. */
  components: {
    dirs: [
      '~/components',
      { path: fileURLToPath(new URL('./node_modules/ui-lib/components', import.meta.url)), prefix: 'U' },
    ],
  },
  hooks: {
    /* This is how `@pinia/nuxt` registers its auto-imports. */
    'imports:extend': (imports) => {
      const from = fileURLToPath(new URL('./node_modules/@pinia/nuxt/dist/runtime/composables.js', import.meta.url))
      imports.push({ name: 'defineStore', from })
    },
  },
})
