import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'

import type { ChunkReloadBlockedEventDetail } from '../../src/deploy-guard/events.ts'
import { type ChunkGuardOptions, createChunkGuard } from '../../src/deploy-guard/runtime/chunk-guard.ts'

/* Решение «перезагружать или нет» на заданных ответах сети. Те же сбои в настоящем браузере — app.test.ts. */

const CHUNK = 'https://cdn.example.com/_nuxt/details.js'
const ENTRY = 'https://cdn.example.com/_nuxt/entry.js'
const chunkError = new TypeError(`Failed to fetch dynamically imported module: ${CHUNK}`)
const safariError = new TypeError('Importing a module script failed.')

/* Чанка ждёт человек или его грузила предзагрузка по ссылке. */
const AWAITED = { isAwaited: true }
const PREFETCH = { isAwaited: false }

const MINUTE = 60_000
const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout }

beforeEach(() => {
  setSystemTime(new Date('2030-01-01T00:00:00Z'))
  const stored = new Map<string, string>()
  Object.assign(globalThis, {
    /* Пауз между проверками не ждём. */
    setTimeout: queueMicrotask,
    sessionStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    },
  })
})

afterEach(() => {
  setSystemTime()
  Object.assign(globalThis, real)
  Reflect.deleteProperty(globalThis, 'sessionStorage')
})

function passMinutes(minutes: number): void {
  setSystemTime(new Date(Date.now() + minutes * MINUTE))
}

const status = (code: number) => () => new Response('', { status: code })
const html = () => new Response('<!DOCTYPE html>', { headers: { 'content-type': 'text/html;charset=utf-8' } })
const offline = () => {
  throw new TypeError('Failed to fetch')
}

/** Сеть отвечает на проверки по порядку, последним ответом — бесконечно. */
function answer(...answers: (() => Response)[]): string[] {
  const asked: string[] = []
  Object.assign(globalThis, {
    async fetch(url: string) {
      asked.push(url)
      return (answers[asked.length - 1] ?? answers.at(-1)!)()
    },
  })
  return asked
}

/* Перезагрузка на той же странице. Словом, а не `undefined`: пустой список и `[undefined]` для `toEqual` равны. */
const IN_PLACE = 'на месте'

function setup(options: Partial<ChunkGuardOptions> = {}) {
  const reloads: string[] = []
  const reports: ChunkReloadBlockedEventDetail[] = []
  const guard = createChunkGuard({
    buildId: 'build-1',
    entryUrl: ENTRY,
    retried: false,
    isLeaving: () => false,
    reload: (target = IN_PLACE) => reloads.push(target),
    report: (detail) => reports.push(detail),
    ...options,
  })
  return { guard, reloads, reports }
}

test.each([
  ['чанка нет на сервере', [status(404)]],
  ['чанка нет в хранилище S3, которое не раскрывает список файлов', [status(403)]],
  ['вместо чанка пришла оболочка приложения', [html]],
  ['выкатка идёт: первым ответил старый под, где чанк ещё лежит', [status(200), status(200), status(404)]],
])('%s → перезагрузка', async (_name, answers) => {
  answer(...answers)
  const { guard, reloads, reports } = setup()

  await guard.chunkFailed(chunkError, AWAITED)

  expect(reloads).toEqual([IN_PLACE])
  expect(reports).toEqual([])
})

test.each([
  ['чанк на месте', status(200), '200'],
  ['сети нет', offline, ''],
  ['шлюз отвечает ошибкой', status(502), '502'],
])('%s → вкладку не трогаем, а сообщаем', async (_name, reply, probe) => {
  const asked = answer(reply)
  const { guard, reloads, reports } = setup()

  await guard.chunkFailed(chunkError, AWAITED)

  expect(reloads).toEqual([])
  expect(reports).toEqual([
    { reason: 'not-stale', error: chunkError, probes: [probe, probe, probe, probe], buildId: 'build-1' },
  ])
  expect(new Set(asked)).toEqual(new Set([CHUNK]))
})

test('Safari не называет упавший файл → проверяется entry той же сборки', async () => {
  const asked = answer(status(404))
  const { guard, reloads } = setup()

  await guard.chunkFailed(safariError, AWAITED)

  expect(asked).toEqual([ENTRY])
  expect(reloads).toEqual([IN_PLACE])
})

test('несколько чанков упали разом → один вердикт', async () => {
  answer(status(200))
  const { guard, reports } = setup()

  await Promise.all([guard.chunkFailed(chunkError, AWAITED), guard.chunkFailed(safariError, AWAITED)])

  expect(reports).toHaveLength(1)
})

test('предзагрузка нашла пропажу → ни перезагрузки, ни отчёта: вкладка цела, страницу откроет щелчок', async () => {
  answer(status(404))
  const { guard, reloads, reports } = setup()

  await guard.chunkFailed(chunkError, PREFETCH)
  expect({ reloads, reports }).toEqual({ reloads: [], reports: [] })

  guard.navigationFailed(chunkError, '/details')
  expect(reloads).toEqual(['/details'])
})

test('мышь провели по меню при упавшей сети → одна проверка и один отчёт на документ, а сбой, которого ждут, проверяется всегда', async () => {
  const asked = answer(offline)
  const { guard, reports } = setup()

  for (const name of ['orders', 'clients', 'details']) {
    await guard.chunkFailed(new TypeError(`Failed to fetch dynamically imported module: ${name}`), PREFETCH)
  }
  expect(reports).toHaveLength(1)
  expect(asked).toHaveLength(4)

  await guard.chunkFailed(chunkError, AWAITED)
  expect(reports).toHaveLength(2)
})

test('пока проверялась предзагрузка, упал чанк, которого ждут → вкладка обновляется', async () => {
  answer(status(404))
  const { guard, reloads } = setup()

  await Promise.all([guard.chunkFailed(chunkError, PREFETCH), guard.chunkFailed(chunkError, AWAITED)])

  expect(reloads).toEqual([IN_PLACE])
})

test('пока шла проверка, человек ушёл → ни перезагрузки, ни отчёта', async () => {
  let leaving = false
  answer(() => {
    leaving = true
    return new Response('', { status: 404 })
  })
  const { guard, reloads, reports } = setup({ isLeaving: () => leaving })

  await guard.chunkFailed(chunkError, AWAITED)

  expect(reloads).toEqual([])
  expect(reports).toEqual([])
})

test('упавший переход перезагружает сразу на свою страницу, без проверки', () => {
  const asked = answer(status(200))
  const { guard, reloads } = setup()

  guard.navigationFailed(chunkError, '/orders?page=2')

  expect(reloads).toEqual(['/orders?page=2'])
  expect(asked).toEqual([])
})

test('ошибка кода — не сбой загрузки: guard молчит', async () => {
  const asked = answer(status(404))
  const { guard, reloads, reports } = setup()
  const bug = new TypeError("Cannot read properties of undefined (reading 'id')")

  await guard.chunkFailed(bug, AWAITED)
  guard.navigationFailed(bug, '/orders')

  expect({ asked, reloads, reports }).toEqual({ asked: [], reloads: [], reports: [] })
})

test('сразу после автоповтора новой перезагрузки нет: она уже не помогла', () => {
  const { guard, reloads, reports } = setup({ retried: true })

  guard.navigationFailed(chunkError, '/orders')
  expect(reloads).toEqual([])
  expect(reports).toEqual([{ reason: 'cooldown', error: chunkError, buildId: 'build-1' }])

  passMinutes(1)
  guard.navigationFailed(chunkError, '/orders')
  expect(reloads).toEqual(['/orders'])
})

test('цикл: три перезагрузки за пять минут, четвёртой нет, позже снова можно', () => {
  const reloadOnce = () => {
    /* Каждая перезагрузка — новый документ: помнит о прошлых только sessionStorage. */
    const { guard, reloads, reports } = setup()
    guard.navigationFailed(chunkError, '/orders')
    return { reloads, reports }
  }

  for (let load = 0; load < 3; load++) {
    expect(reloadOnce().reloads).toEqual(['/orders'])
    passMinutes(1)
  }
  expect(reloadOnce()).toEqual({
    reloads: [],
    reports: [
      {
        reason: 'circuit-breaker',
        error: chunkError,
        probes: [],
        buildId: 'build-1',
        attempts: 4,
        windowMs: 5 * MINUTE,
      },
    ],
  })

  passMinutes(5)
  expect(reloadOnce().reloads).toEqual(['/orders'])
})

test('встроенный браузер запрещает sessionStorage → guard всё равно работает', () => {
  Object.assign(globalThis, {
    sessionStorage: {
      getItem() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    },
  })
  const { guard, reloads } = setup()

  guard.navigationFailed(chunkError, '/orders')

  expect(reloads).toEqual(['/orders'])
})
