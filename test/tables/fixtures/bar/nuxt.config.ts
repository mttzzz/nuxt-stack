/* Проект на Nuxt UI, который берёт панель фильтров из пакета и ничего о ней не настраивает: ни `@source`, ни иконок, ни своих стилей.
   `componentDetection` оставляет Tailwind темы только тех компонентов, что проект зовёт сам или назвал: список — из docs/tables.md. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  ui: {
    fonts: false,
    experimental: {
      componentDetection: [
        'Button',
        'Calendar',
        'FieldGroup',
        'Input',
        'InputNumber',
        'Listbox',
        'Popover',
        'Switch',
        'Tooltip',
      ],
    },
  },
  colorMode: { preference: 'system', fallback: 'light' },
  nitro: { preset: 'bun' },
  stack: { sentry: false },
})
