import { expect, test } from 'bun:test'

import { useOperation } from '@mttzzz/nuxt-stack/operations/client'
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'

import SearchPage from '../app/components/SearchPage.vue'
import { render } from './render'

test('незаглушённый вызов рантайма Nuxt падает с подсказкой', () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    expect(() => render(SearchPage)).toThrow('useRoute не заглушён: mockNuxtRuntime')
  } finally {
    console.warn = warn
  }
})

test('mockNuxtRuntime подменяет его, и .ts под app видит shared/utils без клиента входа', () => {
  mockNuxtRuntime({ useRoute: () => ({ query: { q: 'поиск' } }) })
  expect(render(SearchPage)).toBe('поиск 5 р.')
})

test('опечатка в имени подмены не проходит молча', () => {
  expect(() => mockNuxtRuntime({ useRoutes: () => null })).toThrow('useRoutes')
})

test('подменённый $fetch получает и пакет: он берёт его из globalThis, а не авто-импортом', async () => {
  mockNuxtRuntime({ $fetch: (url: string) => Promise.resolve(`ответ ${url}`) })
  expect(await useOperation().run<string>('/api/orders')).toBe('ответ /api/orders')
})
