/* A Nuxt UI project that uses the filter panel from the package and configures nothing about it: no `@source`,
   no icons, no styles of its own.
   `componentDetection` leaves Tailwind the themes of only those components that the project calls itself or
   has named: the list is from docs/tables.md. */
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
