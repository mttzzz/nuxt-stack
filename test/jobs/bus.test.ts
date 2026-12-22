import { afterAll, describe, expect, it, spyOn } from 'bun:test'

import { assertBunVersion, createBusHandle, startUntilReady } from '../../src/jobs/bus.ts'

/* Общий старт и остановка на поддельном экземпляре: сбои и гонки, которые с настоящим pg-boss не подстроить. */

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

/* С чем остановили экземпляр, когда на всю остановку дали `timeoutMs`. */
async function stopsWithin(timeoutMs: number): Promise<object[]> {
  const boss = fakeBoss()
  const bus = createBusHandle(() => boss, noop)
  await bus.get()
  await bus.stop(timeoutMs)
  await expect(bus.get()).rejects.toThrow('шина задач остановлена')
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

  /* Без остановки каждая неудачная попытка оставляла бы за собой таймеры. */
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

  it('остановка: активным задачам — срок без запаса на отказ остальным, но не меньше секунды; потом шина не поднимается', async () => {
    expect(await stopsWithin(30_000)).toEqual([{ graceful: true, close: true, timeout: 20_000 }])
    expect(await stopsWithin(5_000)).toEqual([{ graceful: true, close: true, timeout: 1_000 }])
  })

  /* Сигнал приходит и посреди старта: незамеченный экземпляр остался бы со своими таймерами. */
  it('остановка во время старта останавливает тот же экземпляр', async () => {
    const boss = fakeBoss(() => Promise.withResolvers<void>().promise)
    const bus = createBusHandle(() => boss, noop)
    void bus.get()

    await bus.stop(30_000)

    expect(boss.stops).toHaveLength(1)
    expect(bus.isStopping()).toBe(true)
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

  it('процесс выключается — повторов нет, и сбой, вызванный остановкой, в отчёт не идёт', async () => {
    let failures = 0

    const started = await startUntilReady({
      start: () => Promise.reject(new Error('шина остановлена')),
      isStopping: () => true,
      onFailure: () => {
        failures += 1
      },
    })

    expect(started).toBe(false)
    expect(failures).toBe(0)
  })
})

it('старый Bun — отказ на загрузке, работающий проходит', () => {
  expect(() => assertBunVersion('1.4.3')).toThrow('нужен Bun 1.4.4 или новее, а работает 1.4.3')
  expect(() => assertBunVersion('1.4.4')).not.toThrow()
  expect(() => assertBunVersion()).not.toThrow()
})
