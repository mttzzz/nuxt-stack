import { expect, test } from 'bun:test'

import { plugin } from 'bun'
import { createSSRApp, defineComponent, h } from 'vue'
import * as compiler from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'

import { compileSfc } from '../../src/test/component/sfc.ts'

/* A server does not know the theme of the browser, and Vue keeps a wrong attribute through hydration: what the server renders must be
   what the browser renders first. */
const box = defineComponent(
  (_, { slots }) =>
    () =>
      slots['default']?.(),
)
const button = defineComponent(() => () => h('button'))

plugin({
  name: 'theme-button',
  setup(build) {
    build.module('nuxt/app', () => ({
      exports: { useNuxtApp: () => ({ $colorMode: { value: 'dark', preference: 'dark' } }) },
      loader: 'object',
    }))
    build.module('#components', () => ({ exports: { UButton: button, UTooltip: box }, loader: 'object' }))
    build.onLoad({ filter: /sidebar\/theme-button\.vue$/u }, async ({ path }) => ({
      contents: compileSfc(compiler, path, await Bun.file(path).text()),
      loader: 'ts',
    }))
  },
})

test('a page rendered by the server offers the dark theme whatever the browser has', async () => {
  /* Imported here: a static import would load the file before the plugin that compiles it. */
  const { default: ThemeButton } = await import('../../src/sidebar/theme-button.vue')
  expect(await renderToString(createSSRApp(ThemeButton))).toContain('aria-label="Тёмная тема"')
})
