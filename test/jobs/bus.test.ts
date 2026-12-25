import { afterAll, describe, expect, it, spyOn } from 'bun:test'

import { assertBunVersion, createBusHandle, startUntilReady } from '../../src/jobs/bus.ts'

/* Shared startup and shutdown on a fake instance: failures and races that cannot be
   staged with a real pg-boss. */

interface FakeBoss {
  stops: object[]
  start: () => Promise<void>
  stop: (options: object) => Promise<void>
}

function fakeBoss(start: () => Promise<void> = async () => {}): FakeBoss {
  const stops: object[] = []
  return {
    stops,
    start,
    stop: async (options) => {
      stops.push(options)
    },
  }
}

const noop = async (): Promise<void> => {}

/* What the instance was stopped with when `timeoutMs` was given for the whole shutdown. */
async function stopsWithin(timeoutMs: number): Promise<object[]> {
  const boss = fakeBoss()
  const bus = createBusHandle(() => boss, noop)
  await bus.get()
  await bus.stop(timeoutMs)
  expect(await bus.get()).toBe(boss)
  return boss.stops
}

describe('createBusHandle', () => {
  it('параллельные вызовы делят один экземпляр и один старт', async () => {
    const created: FakeBoss[] = []
    const bus = createBusHandle(() => {
      created.push(fakeBoss())
      return created.at(-1)!
    }, noop)

    const [first, second] = await Promise.all([bus.get(), bus.get()])

    expect(second).toBe(first)
    expect(await bus.get()).toBe(first)
    expect(created).toHaveLength(1)
  })

  /* Without the stop, every failed attempt would leave timers behind. */
  it('сбой старта или подготовки: экземпляр остановлен, следующий вызов начинает с нового', async () => {
    const broken = fakeBoss(() => Promise.reject(new Error('схемы нет')))
    const unprepared = fakeBoss()
    const healthy = fakeBoss()
    const queue = [broken, unprepared, healthy]
    const bus = createBusHandle(
      () => queue.shift()!,
      (boss) => (boss === unprepared ? Promise.reject(new Error('политика очереди')) : noop()),
    )

    await expect(bus.get()).rejects.toThrow('схемы нет')
    await expect(bus.get()).rejects.toThrow('политика очереди')
    expect(bus.isStarted()).toBe(false)
    expect([broken.stops, unprepared.stops].map((stops) => stops.length)).toEqual([1, 1])

    expect(await bus.get()).toBe(healthy)
    expect(bus.isStarted()).toBe(true)
  })

  it('остановка: активным задачам — срок без запаса на отказ остальным, но не меньше секунды; отправлять — через тот же экземпляр', async () => {
    expect(await stopsWithin(30_000)).toEqual([{ graceful: true, close: true, timeout: 20_000 }])
    expect(await stopsWithin(5_000)).toEqual([{ graceful: true, close: true, timeout: 1_000 }])
  })

  /* The signal also arrives in the middle of startup: an unnoticed instance would be left with its timers. */
  it('остановка во время старта останавливает тот же экземпляр', async () => {
    const boss = fakeBoss(() => Promise.withResolvers<void>().promise)
    const bus = createBusHandle(() => boss, noop)
    void bus.get()

    await bus.stop(30_000)

    expect(boss.stops).toHaveLength(1)
    expect(bus.isStopping()).toBe(true)
  })

  it('первая отправка после остановки: экземпляр только для неё, сразу остановлен и поднявшейся шиной не считается', async () => {
    const boss = fakeBoss()
    const modes: boolean[] = []
    const bus = createBusHandle(
      (sendsOnly) => {
        modes.push(sendsOnly)
        return boss
      },
      async (_boss, sendsOnly) => {
        modes.push(sendsOnly)
      },
    )
    await bus.stop(30_000)

    expect(await bus.get()).toBe(boss)

    expect(modes).toEqual([true, true])
    expect(boss.stops).toEqual([{ graceful: false, close: true, timeout: 1_000 }])
    expect(bus.isStarted()).toBe(false)
  })
})

describe('startUntilReady', () => {
  const sleep = spyOn(Bun, 'sleep').mockResolvedValue(undefined)
  afterAll(() => sleep.mockRestore())

  it('повторяет с удвоением паузы от 5 с до минуты, пока не выйдет', async () => {
    let left = 6
    const failures: number[] = []

    const started = await startUntilReady({
      start: async () => {
        left -= 1
        if (left >= 0) throw new Error('база недоступна')
      },
      isStopping: () => false,
      onFailure: (_error, attempt) => failures.push(attempt),
    })

    expect(started).toBe(true)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000])
    expect(failures).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('сигнал посреди попытки: повторов нет, и сбой, вызванный остановкой, в отчёт не идёт', async () => {
    let stopping = false
    let failures = 0

    const started = await startUntilReady({
      start: () => {
        stopping = true
        return Promise.reject(new Error('шина остановлена'))
      },
      isStopping: () => stopping,
      onFailure: () => {
        failures += 1
      },
    })

    expect(started).toBe(false)
    expect(failures).toBe(0)
  })

  /* `get` still works after a stop: the loop would bring up a bus that nobody needs anymore. */
  it('сигнал в паузе между попытками: следующей нет', async () => {
    let attempts = 0
    let stopping = false
    sleep.mockImplementationOnce(async () => {
      stopping = true
    })

    const started = await startUntilReady({
      start: () => {
        attempts += 1
        return Promise.reject(new Error('база недоступна'))
      },
      isStopping: () => stopping,
      onFailure: () => {},
    })

    expect(started).toBe(false)
    expect(attempts).toBe(1)
  })
})

it('старый Bun — отказ на загрузке, работающий проходит', () => {
  expect(() => assertBunVersion('1.4.3')).toThrow('нужен Bun 1.4.4 или новее, а работает 1.4.3')
  expect(() => assertBunVersion('1.4.4')).not.toThrow()
  expect(() => assertBunVersion()).not.toThrow()
})
