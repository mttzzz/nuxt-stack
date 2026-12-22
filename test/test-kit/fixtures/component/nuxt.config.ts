import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  hooks: {
    /* Так `@pinia/nuxt` регистрирует свои авто-импорты. */
    'imports:extend': (imports) => {
      const from = fileURLToPath(new URL('./node_modules/@pinia/nuxt/dist/runtime/composables.js', import.meta.url))
      imports.push({ name: 'defineStore', from })
    },
  },
})
