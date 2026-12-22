/* Шесть случаев, на пяти из которых падал разбор импортов своими регулярками, и имя из одной буквы. */
import { expect, test } from 'bun:test'

import { render } from './render'

test.each([
  ['prop-shadow', 'правится'],
  ['alias', '2-3'],
  ['alias-to-auto', '1'],
  ['default-import', 'свой 1'],
  ['commented', '3'],
  ['two-blocks', '34'],
  ['render-function', 'жирный'],
  ['template-only', '«без скрипта» 2 р.'],
])('%s', async (name, text) => {
  const { default: component } = await import(`../app/components/cases/${name}.vue`)
  expect(render(component)).toBe(text)
})

test('проп не затеняется авто-импортом', async () => {
  const { default: component } = await import('../app/components/cases/prop-shadow.vue')
  expect(render(component, { readonly: true })).toBe('только чтение')
})

test('options API: проп главнее авто-импорта, а чужое имя в шаблоне подставляется', async () => {
  const { default: component } = await import('../app/components/cases/options-api.vue')
  expect(render(component, { readonly: false })).toBe('правится «поле»')
})

test('тип пропсов из соседнего файла и импорт стилей', async () => {
  const { default: component } = await import('../app/components/cases/typed-props.vue')
  expect(render(component, { title: 'карточка', compact: true })).toBe('карточка кратко')
})

test('чужому компоненту из node_modules ничего не подставляется', async () => {
  const { default: component } = await import('ui-lib/Label.vue')
  const warn = console.warn
  console.warn = () => {}
  try {
    expect(render(component)).toBe('своё')
  } finally {
    console.warn = warn
  }
})

test('document как в браузере с doctype', () => {
  expect(document.compatMode).toBe('CSS1Compat')
})

test('defineStore от @pinia/nuxt в .ts под app берётся из самой pinia', async () => {
  const { useCounterStore } = await import('../app/composables/useCounterStore')
  expect(useCounterStore()).toBe('стор')
})

test('страница открыта по http-адресу: клиенты строят от него свой', () => {
  expect(new URL('/api', window.location.origin).href).toBe('http://localhost/api')
})

test('defineNuxtPlugin и defineNuxtRouteMiddleware отдают то, что им дали', async () => {
  const { default: plugin } = await import('../app/plugins/hello')
  const { default: middleware } = await import('../app/middleware/gate')
  expect([plugin(), middleware()]).toEqual(['плагин', 'проход'])
})
