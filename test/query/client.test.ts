import { afterEach, beforeEach, describe, expect, jest, setSystemTime, spyOn, test } from 'bun:test'

import { focusManager, MutationObserver, onlineManager, type QueryClient, QueryObserver } from '@tanstack/vue-query'

import { createFailureText, describeFailure } from '../../src/errors/index.ts'
import {
  createQueryClient,
  type QueryClientSettings,
  readAfterWrite,
  type ReadFailureReport,
  retryRead,
  shouldRetry,
} from '../../src/query/index.ts'
import { refused, unanswered } from '../errors/helpers/fetch-errors.ts'

/* A real vue-query client; the failures are real `FetchError`s. "No network" is what the browser changes: `navigator.onLine` and the
   event the library listens to. */

const offline = () => unanswered(new TypeError('Failed to fetch'))
/* Cancelled by us: the request's signal is aborted. */
const cancelled = () => unanswered(new DOMException('aborted', 'AbortError'), { signal: AbortSignal.abort() })

let client: QueryClient
const observers: (() => void)[] = []

function setUp(settings: Partial<QueryClientSettings> = {}): QueryClient {
  client = createQueryClient({ staleTime: 0, refetchOnReturn: false, ...settings })
  client.mount()
  return client
}
/* No pauses: the test counts attempts, it does not wait for them. */
const instantly = { queries: { retryDelay: 0 } }

/* An observer, like the one a component on a page has. */
function watch(queryKey: string[], queryFn: () => Promise<unknown>) {
  const observer = new QueryObserver(client, { queryKey, queryFn })
  observers.push(observer.subscribe(() => {}))
  return observer
}

function goOffline() {
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  onlineManager.setOnline(false)
}
function goOnline() {
  Reflect.deleteProperty(navigator, 'onLine')
  onlineManager.setOnline(true)
}

async function microtasks() {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve()
  }
}
/* Advances the fake clock and lets whatever that woke up run. */
async function advance(ms: number) {
  await microtasks()
  jest.advanceTimersByTime(ms)
  await microtasks()
}

/** Waits for the observer's result: vue-query notifications arrive by timer. */
async function until(condition: () => boolean) {
  const deadline = performance.now() + 5000
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('не дождались')
    await new Promise((resolve) => setImmediate(resolve))
  }
}

afterEach(() => {
  jest.useRealTimers()
  setSystemTime()
  jest.restoreAllMocks()
  goOnline()
  focusManager.setFocused(undefined)
  for (const unsubscribe of observers.splice(0)) unsubscribe()
  client?.unmount()
  client?.clear()
})

/* How many times the client calls a read that always fails this way. */
async function attempts(failure: unknown, settings: Partial<QueryClientSettings> = {}) {
  setUp({ defaultOptions: instantly, ...settings })
  const queryFn = jest.fn(() => Promise.reject(failure))
  await client.fetchQuery({ queryKey: ['items'], queryFn }).catch(() => {})
  return queryFn.mock.calls.length
}

describe('что повторяется', () => {
  test.each([
    ['обрыв', offline()],
    ['обрыв тела', new TypeError('Load failed')],
    ['срок', unanswered(new DOMException('signal timed out', 'TimeoutError'))],
    ['502', refused(502, '')],
    ['503', refused(503, { message: 'Сессию не прочитать' })],
    ['504', refused(504, '')],
    ['голый AbortError: так Firefox рвёт тело', new DOMException('The operation was aborted.', 'AbortError')],
  ])('%s — ещё четыре раза', async (_name, error) => {
    expect(await attempts(error)).toBe(5)
  })

  test.each([
    ['500', refused(500, '')],
    ['501', refused(501, '')],
    ['409', refused(409, '')],
    ['429', refused(429, '')],
    ['401', refused(401, '')],
    ['своя ошибка', new TypeError('x is not a function')],
    ['отмена', cancelled()],
  ])('%s — нет', async (_name, error) => {
    expect(await attempts(error)).toBe(1)
  })

  test('retries: 0 — решает кнопка', async () => {
    expect(await attempts(offline(), { retries: 0 })).toBe(1)
  })

  test('retry проекта по умолчанию не перебивает правило', async () => {
    const forced = { queries: { retry: 7, retryDelay: 0 } } as QueryClientSettings['defaultOptions']
    expect(await attempts(refused(500, ''), { defaultOptions: forced })).toBe(1)
  })

  test('запись не повторяется даже при обрыве', async () => {
    setUp()
    const mutationFn = jest.fn(() => Promise.reject(offline()))
    await new MutationObserver(client, { mutationFn }).mutate().catch(() => {})
    expect(mutationFn).toHaveBeenCalledTimes(1)
  })

  test.each([
    [0, [500, 1000, 2000, 4000, 4000]],
    [1, [1000, 2000, 4000, 8000, 8000]],
  ])('паузы 1–2–4–8 с с разбросом (Math.random = %i)', async (random, pauses) => {
    jest.useFakeTimers()
    spyOn(Math, 'random').mockReturnValue(random)
    setUp({ retries: pauses.length })
    const queryFn = jest.fn(() => Promise.reject(offline()))
    void client.fetchQuery({ queryKey: ['items'], queryFn }).catch(() => {})
    for (const [index, pause] of pauses.entries()) {
      await advance(pause - 1)
      expect(queryFn).toHaveBeenCalledTimes(index + 1)
      await advance(1)
      expect(queryFn).toHaveBeenCalledTimes(index + 2)
    }
  })

  test('shouldRetry — то же правило для своего потолка', () => {
    expect(shouldRetry(0, offline())).toBe(true)
    expect(shouldRetry(3, refused(503, ''))).toBe(true)
    expect(shouldRetry(4, offline())).toBe(false)
    expect(shouldRetry(0, refused(500, ''))).toBe(false)
  })
})

describe('свой клиент API', () => {
  class ApiError extends Error {
    code: number | undefined
    constructor(code: number | undefined) {
      super('Failed to fetch')
      this.code = code
    }
  }
  const statusOf = (error: unknown) => (error instanceof ApiError ? error.code : undefined)

  test.each([
    [0, 5],
    [503, 5],
    [500, 1],
    [undefined, 1],
  ])('statusOf = %p — попыток %i', async (code, expected) => {
    expect(await attempts(new ApiError(code), { statusOf })).toBe(expected)
  })

  test('401 по statusOf зовёт onUnauthorized', async () => {
    const onUnauthorized = jest.fn()
    await attempts(new ApiError(401), { statusOf, onUnauthorized })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  test('в отчёт идут только сбои без ответа', async () => {
    const reports: ReadFailureReport[] = []
    setUp({ statusOf, retries: 0, onReadFailure: (report) => reports.push(report) })
    for (const code of [0, 404, undefined]) {
      watch([String(code)], () => Promise.reject(new ApiError(code)))
    }
    await until(() => reports.length === 2)
    expect(reports.map(({ kind, queryKey }) => [kind, queryKey])).toEqual([
      ['network', ['0']],
      ['bug', ['undefined']],
    ])
  })
})

describe('без сети', () => {
  test('запись отказывает сразу и сама потом не уходит', async () => {
    setUp()
    goOffline()
    const mutationFn = jest.fn(() => Promise.reject(offline()))
    const observer = new MutationObserver(client, { mutationFn })
    const result = observer.mutate().catch((error: unknown) => error)
    await until(() => observer.getCurrentResult().status !== 'pending' || observer.getCurrentResult().isPaused)
    expect(observer.getCurrentResult()).toMatchObject({ status: 'error', isPaused: false })
    await result
    goOnline()
    await microtasks()
    expect(mutationFn).toHaveBeenCalledTimes(1)
  })

  test('чтение отказывает сразу, без повторов, и перечитывается само, когда сеть вернулась', async () => {
    setUp({ defaultOptions: instantly })
    goOffline()
    let online = false
    const queryFn = jest.fn(() => (online ? Promise.resolve('данные') : Promise.reject(offline())))
    const observer = watch(['items'], queryFn)
    await until(() => observer.getCurrentResult().isError || observer.getCurrentResult().fetchStatus === 'paused')
    expect(observer.getCurrentResult()).toMatchObject({ status: 'error', fetchStatus: 'idle' })
    expect(queryFn).toHaveBeenCalledTimes(1)

    online = true
    goOnline()
    await until(() => observer.getCurrentResult().isSuccess)
    expect(observer.getCurrentResult().data).toBe('данные')
    expect(queryFn).toHaveBeenCalledTimes(2)
  })

  test('страницу открыли уже без сети, и события `offline` не было — сеть вернулась, чтение перечитывается', async () => {
    setUp({ defaultOptions: instantly })
    const broken = watch(['broken'], () => Promise.reject(refused(500, '')))
    await until(() => broken.getCurrentResult().isError)
    expect(onlineManager.isOnline()).toBe(true)

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    let online = false
    const queryFn = jest.fn(() => (online ? Promise.resolve('данные') : Promise.reject(offline())))
    const observer = watch(['items'], queryFn)
    await until(() => observer.getCurrentResult().isError)

    /* Subsequent reads and writes still fail immediately instead of pausing. */
    const later = watch(['later'], () => Promise.reject(offline()))
    await until(() => later.getCurrentResult().isError || later.getCurrentResult().fetchStatus === 'paused')
    expect(later.getCurrentResult()).toMatchObject({ status: 'error', fetchStatus: 'idle' })
    const write = new MutationObserver(client, { mutationFn: () => Promise.reject(offline()) })
    await expect(write.mutate()).rejects.toThrow()

    online = true
    goOnline()
    await until(() => observer.getCurrentResult().isSuccess)
    expect(queryFn).toHaveBeenCalledTimes(2)
  })

  test('refetchOnReconnect из старых настроек проекта не оставляет упавшее чтение с ошибкой', async () => {
    setUp({
      defaultOptions: {
        // @ts-expect-error — the package owns refetching on reconnect: the type forbids setting it, and bypassing the type has no effect
        queries: { refetchOnReconnect: false },
      },
    })
    goOffline()
    let online = false
    const observer = watch(['items'], () => (online ? Promise.resolve('данные') : Promise.reject(offline())))
    await until(() => observer.getCurrentResult().isError)
    online = true
    goOnline()
    await until(() => observer.getCurrentResult().isSuccess)
  })

  test('показанные вечно свежие данные по возврату сети не перечитываются', async () => {
    setUp({ staleTime: Number.POSITIVE_INFINITY })
    const queryFn = jest.fn(() => Promise.resolve('данные'))
    const observer = watch(['items'], queryFn)
    await until(() => observer.getCurrentResult().isSuccess)
    goOffline()
    goOnline()
    await microtasks()
    expect(queryFn).toHaveBeenCalledTimes(1)
  })
})

describe('401', () => {
  test('каждый раз, и от чтения, и от записи', async () => {
    const onUnauthorized = jest.fn()
    setUp({ onUnauthorized })
    const error = refused(401, '')
    await client.fetchQuery({ queryKey: ['items'], queryFn: () => Promise.reject(error) }).catch(() => {})
    await client.fetchQuery({ queryKey: ['items'], queryFn: () => Promise.reject(error) }).catch(() => {})
    await new MutationObserver(client, { mutationFn: () => Promise.reject(error) }).mutate().catch(() => {})
    expect(onUnauthorized.mock.calls).toEqual([[error], [error], [error]])
  })

  test('403 не выход', async () => {
    const onUnauthorized = jest.fn()
    await attempts(refused(403, ''), { onUnauthorized })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })
})

function reporting() {
  const reports: ReadFailureReport[] = []
  setUp({ retries: 0, onReadFailure: (report) => reports.push(report) })
  return reports
}
const failed = (observer: { getCurrentResult: () => { isError: boolean } }) =>
  until(() => observer.getCurrentResult().isError)

describe('отчёт о сбое чтения', () => {
  test('строки, а не сама ошибка; раз в 10 минут на запрос', async () => {
    const reports = reporting()
    const observer = watch(['items', '1'], () => Promise.reject(offline()))
    await failed(observer)
    expect(reports).toEqual([
      {
        kind: 'network',
        queryKey: ['items', '1'],
        hadData: false,
        errorName: 'FetchError',
        errorMessage: '[GET] "/api/items": <no response> Failed to fetch',
      },
    ])

    await observer.refetch()
    expect(reports).toHaveLength(1)

    await watch(['other'], () => Promise.reject(offline())).refetch()
    expect(reports).toHaveLength(2)

    setSystemTime(Date.now() + 10 * 60_000)
    await observer.refetch()
    expect(reports).toHaveLength(3)
    expect(reports[2]?.queryKey).toEqual(['items', '1'])
  })

  test('hadData отличает плашку поверх данных от пустого экрана', async () => {
    const reports = reporting()
    let fail = false
    const observer = watch(['items'], () => (fail ? Promise.reject(offline()) : Promise.resolve('данные')))
    await until(() => observer.getCurrentResult().isSuccess)
    fail = true
    await observer.refetch()
    expect(reports).toMatchObject([{ hadData: true }])
  })

  test.each([
    ['ответ 500', refused(500, '')],
    ['ответ 503', refused(503, '')],
    ['отмена', cancelled()],
  ])('молчит: %s', async (_name, error) => {
    const reports = reporting()
    await failed(watch(['items'], () => Promise.reject(error)))
    expect(reports).toEqual([])
  })

  test('молчит без наблюдателей: этого никто не видел', async () => {
    const reports = reporting()
    await client.prefetchQuery({ queryKey: ['items'], queryFn: () => Promise.reject(offline()) })
    expect(reports).toEqual([])
  })

  test('молчит без сети', async () => {
    const reports = reporting()
    goOffline()
    await failed(watch(['items'], () => Promise.reject(offline())))
    expect(reports).toEqual([])
  })

  test('своя ошибка — bug', async () => {
    const reports = reporting()
    await failed(watch(['items'], () => Promise.reject(new RangeError('мимо'))))
    expect(reports).toMatchObject([{ kind: 'bug', errorName: 'RangeError', errorMessage: 'мимо' }])
  })
})

test('чтение, отменённое самим клиентом, — не сбой', async () => {
  setUp()
  const read = client
    .fetchQuery({ queryKey: ['items'], queryFn: () => new Promise(() => {}) })
    .catch((error: unknown) => error)
  await client.cancelQueries({ queryKey: ['items'] })
  const error = await read
  expect(describeFailure(error).kind).toBe('aborted')
  expect(createFailureText()(error, { fallback: 'Не получилось', isWrite: true })).toBeUndefined()
})

test('onWriteFailure получает ошибку и meta мутации', async () => {
  const onWriteFailure = jest.fn()
  setUp({ onWriteFailure })
  const error = refused(409, { message: 'Уже есть' })
  await new MutationObserver(client, { mutationFn: () => Promise.reject(error), meta: { title: 'Сохранение' } })
    .mutate()
    .catch(() => {})
  expect(onWriteFailure.mock.calls).toEqual([[error, { title: 'Сохранение' }]])
})

test('defaultOptions проекта доезжают до запросов', async () => {
  setUp({ defaultOptions: { queries: { gcTime: 1234 }, mutations: { gcTime: 5678 } } })
  await client.fetchQuery({ queryKey: ['items'], queryFn: () => Promise.resolve(1) })
  const [query] = client.getQueryCache().getAll()
  expect(query?.gcTime).toBe(1234)
  const observer = new MutationObserver(client, { mutationFn: () => Promise.resolve(1) })
  await observer.mutate()
  expect(client.getMutationCache().getAll()[0]?.options.gcTime).toBe(5678)
})

async function returnAfter(ms: number, settings: Partial<QueryClientSettings>, invalidate = false) {
  setUp(settings)
  const queryFn = jest.fn(() => Promise.resolve('данные'))
  const observer = watch(['items'], queryFn)
  await until(() => observer.getCurrentResult().isSuccess)
  if (invalidate) await client.invalidateQueries({ queryKey: ['items'], refetchType: 'none' })
  focusManager.setFocused(false)
  setSystemTime(Date.now() + ms)
  focusManager.setFocused(true)
  await microtasks()
  return queryFn.mock.calls.length - 1
}

describe('возврат на вкладку', () => {
  test.each([
    ['порог не прошёл', 20_000, { refetchOnReturn: 30_000 }, 0],
    ['порог прошёл', 31_000, { refetchOnReturn: 30_000 }, 1],
    [
      'порог прошёл, а данные вечно свежие',
      31_000,
      { refetchOnReturn: 30_000, staleTime: Number.POSITIVE_INFINITY },
      1,
    ],
    ['false', 3_600_000, { refetchOnReturn: false }, 0],
    ['true — устаревшее', 1, { refetchOnReturn: true }, 1],
    ['true, данные свежие', 1, { refetchOnReturn: true, staleTime: 60_000 }, 0],
  ])('%s', async (_name, ms, settings, refetches) => {
    expect(await returnAfter(ms, settings)).toBe(refetches)
  })

  test('помеченное invalidateQueries сильнее порога', async () => {
    expect(await returnAfter(10, { refetchOnReturn: 30_000, staleTime: Number.POSITIVE_INFINITY }, true)).toBe(1)
  })
})

/* The first read returns what was there before the write, and only once it is released. */
function heldServer() {
  let value = 'до записи'
  const releases: (() => void)[] = []
  const queryFn = jest.fn(() => {
    const seen = value
    return new Promise<string>((resolve) => releases.push(() => resolve(seen)))
  })
  return {
    queryFn,
    write: () => (value = 'после записи'),
    release: () => {
      for (const release of releases.splice(0)) release()
    },
  }
}

describe('readAfterWrite', () => {
  test('первое чтение, начатое до записи, не побеждает', async () => {
    setUp()
    const { queryFn, write, release } = heldServer()
    const observer = watch(['items', '1'], queryFn)
    write()
    const read = readAfterWrite(client, ['items'])
    await until(() => queryFn.mock.calls.length === 2)
    release()
    await read
    expect(client.getQueryData(['items', '1'])).toBe('после записи')
    await until(() => observer.getCurrentResult().data === 'после записи')
  })

  test('чтение поверх показанных данных заменяется новым', async () => {
    setUp()
    const { queryFn, write, release } = heldServer()
    const observer = watch(['items'], queryFn)
    release()
    await until(() => observer.getCurrentResult().isSuccess)
    const stale = observer.refetch()
    write()
    const read = readAfterWrite(client, ['items'])
    await until(() => queryFn.mock.calls.length === 3)
    release()
    await Promise.all([read, stale])
    expect(client.getQueryData(['items'])).toBe('после записи')
  })
})

describe('правка застала чтение', () => {
  /* Each read returns what was saved by the time it started, and waits until it is released. */
  let saved: string
  let answers: (() => void)[]
  beforeEach(() => {
    saved = 'старое'
    answers = []
    setUp({ staleTime: Infinity })
  })
  const read = async (): Promise<string> => {
    const value = saved
    const { promise, resolve } = Promise.withResolvers<void>()
    answers.push(resolve)
    await promise
    return value
  }
  const reads = (count: number) => until(() => answers.length === count)
  const answer = () => answers.at(-1)!()
  const state = () => client.getQueryState(['items'])
  const onScreen = (value: string) => until(() => state()?.data === value && state()?.fetchStatus === 'idle')
  function change(filters: { refetchType?: 'none' } = {}, options?: { cancelRefetch: boolean }): void {
    saved = 'новое'
    void client.invalidateQueries({ queryKey: ['items'], ...filters }, options)
  }
  /* An extra read would have gone out on the next tick. */
  async function settled(count: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(answers).toHaveLength(count)
  }

  test('первую загрузку: после её ответа читает ещё раз', async () => {
    watch(['items'], read)
    change()
    await settled(1)
    answer()
    await reads(2)
    expect(state()?.data).toBe('старое')
    answer()
    await onScreen('новое')
    await settled(2)
  })

  test('данные на экране: чтение начато заново, третьего нет', async () => {
    client.setQueryData(['items'], 'прежнее')
    watch(['items'], read)
    void client.invalidateQueries({ queryKey: ['items'] })
    await reads(1)
    change()
    await reads(2)
    answer()
    await onScreen('новое')
    await settled(2)
  })

  test('`cancelRefetch: false`: идущее не обрывает, читает следом', async () => {
    client.setQueryData(['items'], 'прежнее')
    watch(['items'], read)
    void client.invalidateQueries({ queryKey: ['items'] })
    await reads(1)
    change({}, { cancelRefetch: false })
    await settled(1)
    answer()
    await reads(2)
    answer()
    await onScreen('новое')
  })

  test('чтение без экрана остаётся устаревшим: экран прочитает заново', async () => {
    void client.prefetchQuery({ queryKey: ['items'], queryFn: read })
    change()
    answer()
    await until(() => state()?.data === 'старое' && state()?.isInvalidated === true)
    await settled(1)
    watch(['items'], read)
    await reads(2)
    answer()
    await onScreen('новое')
  })

  test("`refetchType: 'none'` — только пометка; просили и так и так — читает", async () => {
    watch(['items'], read)
    change({ refetchType: 'none' })
    answer()
    await until(() => state()?.isInvalidated === true && state()?.data === 'старое')
    await settled(1)

    client.removeQueries()
    watch(['items'], read)
    await reads(2)
    change()
    change({ refetchType: 'none' })
    answer()
    await reads(3)
  })

  test('правки не было — чтение одно', async () => {
    void client.invalidateQueries({ queryKey: ['items'] })
    watch(['items'], read)
    answer()
    await onScreen('старое')
    await settled(1)
  })
})

describe('retryRead', () => {
  test('обрыв и 503 — ещё раз через паузу, ответ приложения — нет', async () => {
    jest.useFakeTimers()
    spyOn(Math, 'random').mockReturnValue(0)
    const run = jest
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(refused(503, ''))
      .mockResolvedValue('строки')
    const result = retryRead(run)
    await advance(500)
    await advance(1000)
    expect(await result).toBe('строки')
    expect(run).toHaveBeenCalledTimes(3)

    const refusal = refused(500, '')
    const once = jest.fn(() => Promise.reject(refusal))
    await expect(retryRead(once)).rejects.toBe(refusal)
    expect(once).toHaveBeenCalledTimes(1)
  })

  test('потолок попыток и последняя ошибка', async () => {
    jest.useFakeTimers()
    const error = refused(502, '')
    const run = jest.fn(() => Promise.reject(error))
    const result = retryRead(run, { retries: 2 }).catch((failure: unknown) => failure)
    await advance(1000)
    await advance(2000)
    expect(await result).toBe(error)
    expect(run).toHaveBeenCalledTimes(3)
  })

  test('без сети не повторяет', async () => {
    goOffline()
    const run = jest.fn(() => Promise.reject(offline()))
    await expect(retryRead(run)).rejects.toThrow('Failed to fetch')
    expect(run).toHaveBeenCalledTimes(1)
  })

  test('отмена во время паузы — сразу отмена, без новой попытки', async () => {
    jest.useFakeTimers()
    const controller = new AbortController()
    const run = jest.fn(() => Promise.reject(offline()))
    const result = retryRead(run, { signal: controller.signal }).catch((failure: unknown) => failure)
    await microtasks()
    controller.abort()
    expect(await result).toBe(controller.signal.reason)
    await advance(60_000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  test('погашенный сигнал не даёт повторить и по сроку', async () => {
    const controller = new AbortController()
    controller.abort(new DOMException('signal timed out', 'TimeoutError'))
    const error = unanswered(new DOMException('signal timed out', 'TimeoutError'))
    const run = jest.fn(() => Promise.reject(error))
    await expect(retryRead(run, { signal: controller.signal })).rejects.toBe(error)
    expect(run).toHaveBeenCalledTimes(1)
  })
})
