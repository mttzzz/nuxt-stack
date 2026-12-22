import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { captureConsoleIntegration, consoleIntegration } from '@sentry/bun'

import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { withReadableTitle } from '../../src/sentry/runtime/utils/readable-title.ts'
import { startSdk, titlesOf } from './helpers/sdk.ts'

/* Шпионы стоят до init: SDK оборачивает уже их, и видно, какими аргументами логгер пишет в консоль. */
const printed: unknown[][] = []
for (const method of ['debug', 'info', 'warn', 'error'] as const) {
  spyOn(console, method).mockImplementation((...args) => {
    printed.push([method, ...args])
  })
}

/* Захват чужой консоли включён, как в проде: строка логгера не должна дать второе событие. */
const sdk = startSdk({
  integrations: [consoleIntegration(), captureConsoleIntegration({ levels: ['warn', 'error'] })],
  beforeSend: withReadableTitle,
})
const logger = createLogger('jobs')

afterAll(() => sdk.stop())
beforeEach(async () => {
  await sdk.take()
  printed.length = 0
})

function failJob(id: number): void {
  logger.warn(`задача ${id}`)
}
function failMail(): void {
  logger.warn('задача 1')
}

describe('заголовок issue', () => {
  const uuid = '6f1c2a8e-3b7d-4c11-9a52-0e4f8d2b7c13'
  class Failure {
    message = 'из класса'
  }
  class Holder {
    error = 'поле экземпляра'
  }

  test.each<[string, unknown[], string]>([
    ['без аргументов', [], '[jobs] упало'],
    ['аргументы без причины', ['текст', 42, null, { attempt: 2 }], '[jobs] упало'],
    ['текст в поле error', [{ error: 'server shutting down', suppressed: 0 }], '[jobs] упало: server shutting down'],
    ['Error в поле error', [{ error: new Error('upstream 502') }], '[jobs] упало: upstream 502'],
    ['объект с message в поле error', [{ error: { message: 'нет места', code: 1 } }], '[jobs] упало: нет места'],
    ['экземпляр с message в поле error', [{ error: new Failure() }], '[jobs] упало: из класса'],
    ['не текст в поле error', [{ error: 500 }], '[jobs] упало'],
    ['пустой текст в поле error', [{ error: '  \n ' }], '[jobs] упало'],
    ['только первый объект', [{ attempt: 2 }, { error: 'позже' }], '[jobs] упало'],
    ['экземпляр класса — не набор полей', [new Holder()], '[jobs] упало'],
    [
      'только первая строка',
      [{ error: '\n  первая\tстрока \r\n    at foo (/a.js:1:1)' }],
      '[jobs] упало: первая строка',
    ],
    [
      'UUID не дробит заголовок',
      [{ error: `Worker ${uuid.toUpperCase()} и ${uuid}` }],
      '[jobs] упало: Worker <uuid> и <uuid>',
    ],
    ['ровно 120 знаков', [{ error: 'y'.repeat(120) }], `[jobs] упало: ${'y'.repeat(120)}`],
    ['длиннее — с многоточием', [{ error: 'y'.repeat(121) }], `[jobs] упало: ${'y'.repeat(119)}…`],
    [
      'эмодзи на границе не режется пополам',
      [{ error: `${'a'.repeat(118)}😀!!` }],
      `[jobs] упало: ${'a'.repeat(118)}…`,
    ],
  ])('%s', async (_name, args, title) => {
    logger.error('упало', ...args)
    expect(titlesOf(await sdk.take())).toEqual([title])
  })
})

test('вызов — одно событие с тегом и аргументами и одна строка в консоли', async () => {
  logger.warn('очередь стоит', { error: 'timeout', queue: 'mail' })
  const events = await sdk.take()

  expect(events).toMatchObject([
    {
      level: 'warning',
      tags: { source: 'jobs' },
      extra: { message: 'очередь стоит', args: [{ error: 'timeout', queue: 'mail' }] },
    },
  ])
  expect(events[0]).not.toHaveProperty('fingerprint')
  expect(printed).toEqual([['warn', '[jobs]', 'очередь стоит', { error: 'timeout', queue: 'mail' }]])
})

test('Error среди аргументов — уходит он сам, со своим типом', async () => {
  const error = new TypeError('boom')
  logger.error('задача упала', { id: 7 }, error, new Error('вторая'))
  const events = await sdk.take()

  expect(titlesOf(events)).toEqual(['TypeError: boom'])
  expect(events[0]).toMatchObject({
    level: 'error',
    tags: { source: 'jobs' },
    extra: { logger: '[jobs] задача упала' },
  })
})

test('одну и ту же ошибку логгер и обработчик выше заводят один раз', async () => {
  const error = new Error('та же')
  logger.error('первый', error)
  logger.error('второй', error)
  expect(await sdk.take()).toHaveLength(1)
})

test('стек события начинается с места вызова: разные id в тексте — та же issue, другое место — другая', async () => {
  for (const id of [1, 2]) failJob(id)
  failMail()
  const stacks = (await sdk.take()).map(({ threads }) => threads?.values[0]?.stacktrace?.frames ?? [])

  expect(stacks.map((frames) => frames.at(-1)?.function)).toEqual(['failJob', 'failJob', 'failMail'])
  expect(stacks[0]).toEqual(stacks[1])
})

test('info — строка и крошка к следующему событию, а не issue', async () => {
  logger.info('шаг', { id: 7 })
  expect(await sdk.take()).toEqual([])
  logger.error('упало')
  const [event] = await sdk.take()

  expect(event?.breadcrumbs?.slice(-2)).toMatchObject([
    { category: 'jobs', message: 'шаг', level: 'info', data: { args: [{ id: 7 }] } },
    { category: 'jobs', message: '[jobs] упало', level: 'error' },
  ])
})

test('аргумент, который нельзя прочитать, не роняет вызывающего', async () => {
  const { proxy: revoked, revoke } = Proxy.revocable({}, {})
  revoke()
  const hostile = {
    get error(): string {
      throw new Error('геттер')
    },
  }
  logger.error('упало', revoked)
  logger.error('упало', hostile)
  expect(titlesOf(await sdk.take())).toEqual(['[jobs] упало', '[jobs] упало'])
})
