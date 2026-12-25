import { expect, test } from 'bun:test'

import { useOperation } from '@mttzzz/nuxt-stack/operations/client'
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'

import ToastButton from '../app/components/ToastButton.vue'
import { render } from './render'

test('заглушки проекта главнее, а названный каталог виден обычному .ts', () => {
  expect(render(ToastButton)).toBe('тост проекта конфиг проекта «шапка»')
})

/* A silently accepted substitution would substitute nothing: the auto-import points to a project file. */
test('имя из файла stubs через mockNuxtRuntime не подменяется молча', () => {
  expect(() => mockNuxtRuntime({ useRuntimeConfig: () => ({}) })).toThrow('useRuntimeConfig')
})

test('$fetch из файла stubs получает и пакет', async () => {
  expect(await useOperation().run<string>('/api/orders')).toBe('заглушка /api/orders')
})

test('файл stubs главнее и для библиотеки, которая берёт рантайм из nuxt/app', async () => {
  const { useRuntimeConfig } = await import('nuxt/app')
  expect(useRuntimeConfig()).toEqual({ public: { title: 'конфиг проекта' } })
})
