import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { loadNuxt } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { setupSentry } from '../../src/sentry/setup.ts'
import type { SentryOptions } from '../../src/sentry/types.ts'
import { installFixture, removeFixture } from './helpers/app.ts'

const OPTIONS: SentryOptions = { dsn: 'https://key@sentry.example.com/42', org: 'example-org', project: 'my-app' }

let dir: string
let nuxt: Nuxt

/* A real Nuxt in dev, the package itself is not running in it: Sentry checks the settings and goes no further. */
beforeAll(async () => {
  dir = await installFixture()
  nuxt = await loadNuxt({ cwd: dir, dev: true, ready: false })
})
afterAll(() => removeFixture(dir))
beforeEach(() => {
  Object.assign(nuxt.options, { _prepare: false })
})

describe('ошибка в настройках видна сразу, уже в dev', () => {
  test.each<[string, Partial<SentryOptions>, string]>([
    ['нет организации', { org: '' }, 'stack.sentry.org'],
    ['нет проекта', { project: '' }, 'stack.sentry.project'],
    ['нет DSN', { dsn: '' }, 'stack.sentry.dsn'],
    ['DSN без проекта', { dsn: 'https://key@sentry.example.com' }, 'не DSN Sentry'],
    ['DSN без ключа', { dsn: 'https://sentry.example.com/42' }, 'не DSN Sentry'],
    ['DSN — не адрес', { dsn: 'секрет' }, 'не DSN Sentry'],
    ['шаблон маршрута не разобрать', { client: { disabledRoutes: ['/a*'] } }, 'не поддержан'],
    ['файла фильтра нет', { errorReportFilter: '~~/server/missing' }, 'файла ~~/server/missing нет'],
  ])('%s', (_name, broken, message) => {
    expect(() => setupSentry({ ...OPTIONS, ...broken }, nuxt)).toThrow(message)
  })
})

test('настройки браузера — в runtimeConfig, файл фильтра находится без расширения', () => {
  setupSentry({ ...OPTIONS, errorReportFilter: '~~/server/utils/error-filter' }, nuxt)
  expect(nuxt.options.runtimeConfig.public.sentry).toEqual({ dsn: OPTIONS.dsn, tunnelEndpoint: '/api/sentry-tunnel' })
})

test('без браузера его настроек нет', () => {
  delete nuxt.options.runtimeConfig.public.sentry
  setupSentry({ ...OPTIONS, client: false }, nuxt)
  expect(nuxt.options.runtimeConfig.public.sentry).toBeUndefined()
})

test('`nuxt prepare` при установке зависимостей: файлов проекта ещё нет, и это не ошибка', () => {
  Object.assign(nuxt.options, { _prepare: true })
  expect(() => setupSentry({ ...OPTIONS, errorReportFilter: '~~/server/missing' }, nuxt)).not.toThrow()
})
