import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'

import { effectScope, type EffectScope, nextTick, shallowRef, watch } from 'vue'

import { directReads } from '../../src/errors/direct-reads.ts'
import type { ListResponse } from '../../src/lists/index.ts'
import { clearListCache, type InfiniteRows, type InfiniteRowsOptions, useInfiniteRows } from '../../src/tables/index.ts'
import { gate, items, openTablesServer, settle, until } from './server.ts'

/* Rows against the real list endpoint and a real Postgres: the cursor, the order and the row comparison are not faked. */

interface Item {
  id: number
  title: string
  status: string
}

interface Extra {
  amount: number
}

const server = await openTablesServer(89)
afterAll(() => server.stop())
beforeEach(async () => {
  await server.reset()
  clearListCache()
})

const scopes: EffectScope[] = []
afterEach(() => {
  jest.useRealTimers()
  for (const scope of scopes.splice(0)) scope.stop()
})

function open(options: Partial<InfiniteRowsOptions<Item, Extra>> = {}) {
  const query = shallowRef<Record<string, unknown>>({})
  const scope = effectScope()
  scopes.push(scope)
  const list: InfiniteRows<Item, Extra> = scope.run(() =>
    useInfiniteRows<Item, Extra>({ url: '/api/items', query: () => query.value, ...options }),
  )!
  return { list, query, scope }
}

const ids = (list: InfiniteRows<Item, Extra>) => list.rows.value.map((row) => row.id)
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index)
const cursorHits = () => server.hits.filter((url) => url.searchParams.has('cursor')).length

async function readAll(list: InfiniteRows<Item, Extra>): Promise<void> {
  while (list.hasMore.value) {
    expect(list.status.value).toBe('success')
    await list.loadMore()
  }
}

async function loadPages(list: InfiniteRows<Item, Extra>, pages: number): Promise<void> {
  await list.refresh()
  for (let page = 1; page < pages; page += 1) {
    await list.loadMore()
  }
}

/** New records are newer than all previous ones: in "newest first" order they go to the top. */
async function insertOnTop(from: number, count: number, title = 'новая'): Promise<number[]> {
  const added = numbers(from, from + count - 1)
  await server.db.insert(items).values(
    added.map((id) => ({
      id,
      ownerId: 'me',
      title: `${title} ${String(id)}`,
      status: 'open',
      amount: 1,
      updatedAt: new Date(Date.parse('2026-03-02T00:00:00Z') + id * 1000),
    })),
  )
  return added.toReversed()
}

/** Move a record in the sort order. */
async function touch(id: number, updatedAt: string): Promise<void> {
  await server.db.$client.unsafe(`update tables_items set updated_at = '${updatedAt}' where id = ${String(id)}`)
}

describe('страницы', () => {
  test('первая страница, следующие с курсора; итоги и extra — только с первой', async () => {
    const { list } = open()
    await list.refresh()
    expect(ids(list)).toEqual(numbers(1, 50))
    expect(list.totalItems.value).toBe(400)
    expect(list.extra.value).toEqual({ amount: 80_200 })
    expect(list.hasMore.value).toBe(true)

    await list.loadMore()
    expect(ids(list)).toEqual(numbers(1, 100))
    expect(list.totalItems.value, 'догрузка итогов не несёт и прежние не стирает').toBe(400)
    expect(list.extra.value).toEqual({ amount: 80_200 })

    await readAll(list)
    expect(ids(list)).toEqual(numbers(1, 400))
    expect(list.hasMore.value).toBe(false)
  })

  test('ручка без `nextCursor` — конец списка, а не вечная догрузка первой страницы', async () => {
    const rows = [{ id: 1, title: 'одна', status: 'open' }]
    server.intercept = () => Response.json({ data: rows })
    const { list } = open()
    await list.refresh()
    expect(list.hasMore.value).toBe(false)
    await list.loadMore()
    expect(server.hits.length).toBe(1)

    /* There was a cursor, but the next page came without one: also the end. */
    server.intercept = (url) =>
      Response.json(url.searchParams.has('cursor') ? { data: [{ id: 2 }] } : { data: rows, nextCursor: 'x' })
    await list.refresh()
    await list.loadMore()
    expect(list.hasMore.value).toBe(false)
    await list.loadMore()
    expect(server.hits.length).toBe(3)
    expect(ids(list)).toEqual([1, 2])
  })

  test('вставки сверху, человек у верха: голова начинает список заново — все 405 из 405', async () => {
    const { list } = open()
    await loadPages(list, 4)
    const added = await insertOnTop(501, 5)

    await list.refreshHead()
    expect(ids(list), 'the loaded depth, read anew').toEqual([...added, ...numbers(1, 195)])
    expect(list.totalItems.value, 'тихое обновление несёт и итоги').toBe(405)
    expect(list.extra.value).toEqual({ amount: 80_205 })

    await readAll(list)
    expect(ids(list)).toEqual([...added, ...numbers(1, 400)])
  })

  test('вставки сверху, человек в глубине: строки не сдвигаются, новые под пилюлей; клик — все 405', async () => {
    const { list } = open()
    await loadPages(list, 4)
    list.nearTop.value = false
    const added = await insertOnTop(501, 5)
    const seq = list.scrollTopSeq.value

    await list.refreshHead()
    expect(ids(list)).toEqual(numbers(1, 200))
    expect(list.pendingHeadCount.value).toBe(5)
    expect(list.totalItems.value).toBe(405)
    await readAll(list)
    expect(ids(list)).toEqual(numbers(1, 400))

    await list.applyPendingHead()
    expect(list.pendingHeadCount.value).toBe(0)
    expect(list.scrollTopSeq.value).toBe(seq + 1)
    expect(list.nearTop.value).toBe(true)
    await readAll(list)
    expect(ids(list)).toEqual([...added, ...numbers(1, 400)])
  })

  test('вернулся наверх прокруткой: новые встают сами, один запрос и без прыжка; ждать нечего — запроса нет', async () => {
    const { list } = open()
    await loadPages(list, 2)
    list.nearTop.value = false
    const added = await insertOnTop(501, 7)
    await list.refreshHead()
    expect(list.pendingHeadCount.value).toBe(7)
    const [seq, sent] = [list.scrollTopSeq.value, server.hits.length]

    list.nearTop.value = true
    await until(() => list.pendingHeadCount.value === 0)
    expect(ids(list), 'at the top nobody looks below: the loaded depth and no more').toEqual([
      ...added,
      ...numbers(1, 93),
    ])
    expect(server.hits.length).toBe(sent + 1)
    expect(list.scrollTopSeq.value).toBe(seq)

    for (const isTop of [false, true, false, true]) {
      list.nearTop.value = isTop
      await settle()
    }
    expect(server.hits.length).toBe(sent + 1)
  })

  test('дрожание у границы, пока голова летит: запрос один', async () => {
    const { list } = open()
    await list.refresh()
    list.nearTop.value = false
    const added = await insertOnTop(501, 2)
    await list.refreshHead()
    const sent = server.hits.length
    const slow = gate()
    server.late = slow.hold

    list.nearTop.value = true
    await until(() => server.hits.length === sent + 1)
    for (const isTop of [false, true, false, true]) {
      list.nearTop.value = isTop
      await settle()
    }
    server.late = undefined
    slow.release()
    await until(() => list.pendingHeadCount.value === 0)
    await settle()
    expect(ids(list).slice(0, 3)).toEqual([...added, 1])
    expect(server.hits.length).toBe(sent + 1)
  })

  test('строки, переехавшие в сортировке, не теряются и не двоятся', async () => {
    const { list } = open()
    await loadPages(list, 2)
    /* From the third, not yet loaded page to the very top; from the first to the very bottom. */
    await touch(150, '2026-03-02T00:00:00Z')
    await touch(5, '2026-01-01T00:00:00Z')

    await list.refreshHead()
    expect(ids(list)[0]).toBe(150)
    await readAll(list)
    expect(ids(list).toSorted((a, b) => a - b)).toEqual(numbers(1, 400))
  })

  test('уехавшая вниз уже показанная строка приходит второй раз и не двоится', async () => {
    const { list } = open()
    await loadPages(list, 2)
    await touch(5, '2026-01-01T00:00:00Z')
    await readAll(list)
    expect(ids(list).filter((id) => id === 5)).toHaveLength(1)
    expect(ids(list)).toHaveLength(400)
  })

  test('клик по пилюле, пока едет следующая страница: она прежнего курсора и не вклеивается', async () => {
    const { list } = open()
    await list.refresh()
    list.nearTop.value = false
    await insertOnTop(501, 2)
    await list.refreshHead()
    const slow = gate()
    server.intercept = (url) => (url.searchParams.has('cursor') ? slow.hold() : undefined)

    const next = list.loadMore()
    await list.applyPendingHead()
    slow.release()
    await next
    expect(ids(list)).toEqual([502, 501, ...numbers(1, 48)])
    expect(list.status.value).toBe('success')
    server.intercept = undefined
    await readAll(list)
    expect(ids(list)).toEqual([502, 501, ...numbers(1, 400)])
  })

  test('список начался заново с тем же курсором (offset): страница прежнего не вклеивается, строка на стыке цела', async () => {
    const { list, query } = open()
    query.value = { sortBy: 'byOffset' }
    await list.refresh()
    const slow = gate()
    server.late = (url) => (url.searchParams.has('cursor') ? slow.hold() : undefined)

    const next = list.loadMore()
    await until(() => cursorHits() === 1)
    await settle()
    await insertOnTop(501, 1)
    await list.refreshHead()
    slow.release()
    await next

    expect(ids(list)).toEqual([501, ...numbers(1, 49)])
    expect(list.status.value).toBe('success')
    await readAll(list)
    expect(ids(list)).toEqual([501, ...numbers(1, 400)])
  })

  test('страница прежнего списка упала, когда он уже начался заново: ошибки на экране нет', async () => {
    const { list } = open()
    await list.refresh()
    const slow = gate()
    server.intercept = async (url) => {
      if (!url.searchParams.has('cursor')) return undefined
      await slow.hold()
      return new Response(null, { status: 500 })
    }

    const next = list.loadMore()
    await until(() => cursorHits() === 1)
    await list.refreshHead()
    slow.release()
    await next

    expect(list.status.value).toBe('success')
    expect(list.failure.value).toBeUndefined()
  })
})

describe('один запрос первой страницы', () => {
  test('три быстрые смены фильтра — два запроса, ответ последней выборки', async () => {
    const { list, query } = open()
    await list.refresh()
    server.hits.length = 0
    const slow = gate()
    server.intercept = () => slow.hold()

    query.value = { status: 'open' }
    await until(() => server.hits.length === 1)
    query.value = { status: 'done' }
    await nextTick()
    query.value = { status: 'open', search: 'запись 1' }
    await nextTick()
    await settle()
    expect(server.hits.length, 'пока первый в пути, второй не уходит').toBe(1)
    slow.release()
    await until(() => list.status.value === 'success')
    await settle()

    expect(server.hits.length).toBe(2)
    expect(server.hits.at(-1)?.searchParams.get('search')).toBe('запись 1')
    expect(list.rows.value.every((row) => row.status === 'open' && row.title.startsWith('запись 1'))).toBe(true)
    expect(list.scrollTopSeq.value, 'новая выборка — к началу').toBe(1)
  })

  test('пустой ответ — тоже ответ на экране: пока едет следующий, `stale`', async () => {
    const { list, query } = open()
    query.value = { search: 'нет такой' }
    const loading = list.refresh()
    expect(list.stale.value, 'первой загрузке показывать нечего').toBe(false)
    await loading
    expect(list.isEmpty.value).toBe(true)

    const slow = gate()
    server.intercept = () => slow.hold()
    query.value = { search: 'нет такой записи' }
    await until(() => server.hits.length === 2)
    expect(list.stale.value).toBe(true)
    slow.release()
    await until(() => list.status.value === 'success')
    expect(list.stale.value).toBe(false)

    server.intercept = () => Response.json({ message: 'нет' }, { status: 500 })
    await list.refresh()
    void list.refresh()
    expect(list.stale.value, 'после сбоя на экране ничего нет').toBe(false)
  })

  test('смены в один такт — один запрос', async () => {
    const { list, query } = open()
    await list.refresh()
    server.hits.length = 0
    query.value = { status: 'open' }
    query.value = { status: 'done' }
    await until(() => list.status.value === 'success')
    await settle()
    expect(server.hits.length).toBe(1)
  })

  test('события во время загрузки — одно обновление головы после неё', async () => {
    const { list } = open()
    const loading = list.refresh()
    void list.refreshHead()
    void list.refreshHead()
    await loading
    await settle()
    expect(server.hits.length).toBe(2)
  })

  test('событие, пришедшее до старта загрузки, ею покрыто: лишнего запроса после неё нет', async () => {
    const { list } = open()
    await list.refresh()
    server.hits.length = 0
    const slow = gate()
    server.intercept = () => slow.hold()
    void list.refreshHead()
    void list.refreshHead()
    const reloaded = list.refresh()
    slow.release()
    await reloaded
    await settle()
    expect(server.hits.length, 'летевшая голова и загрузка').toBe(2)
  })

  test('свой транспорт, не слушающий сигнал, список тоже не запирает', async () => {
    jest.useFakeTimers()
    /* The `/lists` endpoint response fits the rows as is: `bun check` would catch a protocol mismatch. */
    const { list } = open({ request: (): Promise<ListResponse<Item, Extra>> => new Promise(() => {}) })
    const loading = list.refresh()
    jest.advanceTimersByTime(20_000)
    await loading
    expect(list.failure.value?.kind).toBe('timeout')
  })

  test('строки не стираются до ответа и подменяются одним куском', async () => {
    const { list, query } = open()
    await loadPages(list, 2)
    const frames: string[] = []
    const stop = watch(
      () => `${String(list.rows.value.length)}|${String(list.totalItems.value)}|${String(list.extra.value?.amount)}`,
      (frame) => frames.push(frame),
    )

    query.value = { status: 'open' }
    await nextTick()
    expect(list.status.value).toBe('pending')
    expect(list.stale.value).toBe(true)
    expect(ids(list)).toEqual(numbers(1, 100))
    await until(() => list.status.value === 'success')
    await nextTick()
    stop()

    expect(frames).toEqual(['50|200|40200'])
    expect(list.stale.value).toBe(false)
  })

  test('зависший запрос прежней выборки держит новую не дольше 3 с', async () => {
    jest.useFakeTimers()
    const { list, query } = open()
    server.intercept = () => {
      server.intercept = undefined
      return new Promise<Response>(() => {})
    }
    void list.refresh()
    await until(() => server.hits.length === 1)
    query.value = { status: 'open' }
    await nextTick()
    await settle()
    jest.advanceTimersByTime(2999)
    await settle()
    expect(server.hits.length, 'первый ещё в пути').toBe(1)

    jest.advanceTimersByTime(1)
    await until(() => server.hits.length === 2, 'запрос новой выборки')
    jest.useRealTimers()
    await until(() => list.status.value === 'success')
    expect(list.rows.value.every((row) => row.status === 'open')).toBe(true)
    expect(list.failure.value).toBeUndefined()
  })

  test('срок один на повтор и на тело: заголовки пришли, а тело нет — `timeout`', async () => {
    jest.useFakeTimers()
    const { list } = open()
    server.intercept = () => {
      if (server.hits.length === 1) return new Response(null, { status: 503 })
      return new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'application/json' } })
    }
    void list.refresh()
    let waited = 0
    while (server.hits.length < 2 && waited < 5000) {
      await settle()
      jest.advanceTimersByTime(100)
      waited += 100
    }
    expect(server.hits.length, 'повтор после 503').toBe(2)
    jest.advanceTimersByTime(19_999 - waited)
    await settle()
    expect(list.status.value).toBe('pending')

    jest.advanceTimersByTime(1)
    await until(() => list.status.value === 'error')
    expect(list.failure.value?.kind).toBe('timeout')
  })

  test('новая выборка не ждёт паузу повтора прежней', async () => {
    jest.useFakeTimers()
    const { list, query } = open()
    server.intercept = () => {
      server.intercept = undefined
      return new Response(null, { status: 503 })
    }
    void list.refresh()
    await until(() => server.hits.length === 1)
    await settle()
    query.value = { status: 'open' }
    await until(() => list.status.value === 'success')
    expect(server.hits.length).toBe(2)
    expect(list.rows.value.every((row) => row.status === 'open')).toBe(true)
  })

  test('выборку сменили, пока прежний запрос был в пути, а он упал — паузы тоже нет', async () => {
    jest.useFakeTimers()
    const { list, query } = open()
    const slow = gate()
    server.intercept = () => {
      server.intercept = undefined
      return slow.hold().then(() => new Response(null, { status: 503 }))
    }
    void list.refresh()
    await until(() => server.hits.length === 1)
    query.value = { status: 'open' }
    await nextTick()
    slow.release()
    await until(() => list.status.value === 'success')
    expect(server.hits.length).toBe(2)
  })

  test('обрезанный JSON — обрыв, а не пустой список: повтор читает целиком', async () => {
    const { list } = open()
    server.intercept = () => {
      server.intercept = undefined
      return new Response('{"data":[{"id":1', { headers: { 'content-type': 'application/json' } })
    }
    await list.refresh()
    expect(server.hits.length).toBe(2)
    expect(list.status.value).toBe('success')
    expect(ids(list)).toEqual(numbers(1, 50))
  })

  test('размонтирование обрывает запрос, ничего не меняет и не отправляет следом', async () => {
    const { list, query, scope } = open()
    server.intercept = () => new Promise<Response>(() => {})
    const loading = list.refresh()
    await until(() => server.hits.length === 1)
    scope.stop()
    query.value = { status: 'open' }
    await loading
    await settle()
    expect(server.hits.length).toBe(1)
    expect(list.status.value).toBe('pending')
    expect(list.failure.value).toBeUndefined()
  })
})

const broken = () => Response.json({ statusCode: 500, message: 'Сломалось' }, { status: 500 })

/* The event is already accounted for and will not come again: without the strip the rows would stay as before, and nobody would say so. */
test('тихое обновление упало — о нём узнаёт общая полоска; её повтор догоняет, удача снимает', async () => {
  const { list } = open()
  await list.refresh()
  const read = [...directReads].at(-1)!
  expect(read.error()).toBeUndefined()
  const loadedBy = Date.now()

  await touch(7, '2026-03-05T00:00:00Z')
  server.intercept = broken
  await list.refreshHead()
  expect(list.status.value).toBe('success')
  expect(list.failure.value).toBeUndefined()
  expect(read.error()).toMatchObject({ status: 500 })
  expect(read.hasData()).toBe(true)
  expect(read.staleSince?.()).toBeLessThanOrEqual(loadedBy)

  server.intercept = undefined
  await read.retry(false)
  expect(ids(list)[0]).toBe(7)
  expect(read.error()).toBeUndefined()

  /* There are no rows on screen, so nothing can go stale: the strip would name the time of data that never existed. */
  server.intercept = broken
  await list.refresh()
  expect(list.failure.value?.status).toBe(500)
  await list.refreshHead()
  expect(read.error()).toMatchObject({ status: 500 })
  expect([read.hasData(), read.staleSince?.()]).toEqual([false, undefined])
})

test('первая загрузка упала — полоска помнит сбой до ответа, а не до новой попытки; пока та идёт, второй не нужно', async () => {
  const { list } = open()
  server.intercept = broken
  await list.refresh()
  const read = [...directReads].at(-1)!
  const slow = gate()
  server.intercept = () => slow.hold()
  const before = server.hits.length
  const reading = read.retry(false)
  await until(() => server.hits.length === before + 1)
  expect(list.status.value).toBe('pending')
  expect(read.error()).toMatchObject({ status: 500 })
  const again = read.retry(false)
  slow.release()
  await Promise.all([reading, again])
  expect(server.hits.length).toBe(before + 1)
  expect(list.status.value).toBe('success')
  expect(read.error()).toBeUndefined()
})

test('не пришла следующая страница — полоска знает, что показанное свежее; её повтор просит эту страницу', async () => {
  const { list } = open()
  await list.refresh()
  const read = [...directReads].at(-1)!
  list.nearTop.value = false
  server.intercept = (url) => (url.searchParams.has('cursor') ? broken() : undefined)
  await list.loadMore()
  expect(read.error()).toMatchObject({ status: 500 })
  expect([read.hasData(), read.staleSince?.()]).toEqual([true, undefined])
  await list.refreshHead()
  expect(read.error(), 'свежая голова страницу не вернула').toBeDefined()

  server.intercept = undefined
  await read.retry(false)
  expect(ids(list)).toEqual(numbers(1, 100))
  expect(read.error()).toBeUndefined()
})

describe('a read under way, as the strip sees it', () => {
  const down = () => new Response('no healthy upstream', { status: 503 })
  const lastRead = () => [...directReads].at(-1)!

  test('the first load: awaited since the request, its own retries included, and named by its last refusal', async () => {
    const { list } = open()
    server.intercept = down
    const before = Date.now()
    void list.refresh()
    expect(lastRead().asking?.()).toEqual({ since: expect.any(Number), isQuiet: false } as never)
    await until(() => lastRead().asking?.()?.error !== undefined)
    const { since, error } = lastRead().asking!()!
    expect(error).toMatchObject({ status: 503 })
    await until(() => server.hits.length >= 2)
    expect(lastRead().asking?.()?.since).toBe(since)
    expect(since - before).toBeLessThan(100)
    expect(lastRead().error()).toBeUndefined()

    /* A person asks: the pause between the retries is not waited for. */
    server.intercept = undefined
    const asked = Date.now()
    await lastRead().retry(true)
    expect([list.status.value, lastRead().asking?.()]).toEqual(['success', undefined])
    expect(Date.now() - asked, 'the second pause is a second at least').toBeLessThan(900)
  })

  test('a quiet refresh is worth a word only once it is refused; the time of the rows is known', async () => {
    const { list } = open()
    await list.refresh()
    const slow = gate()
    server.intercept = () => slow.hold()
    const loadedBy = Date.now()
    void list.refreshHead()
    await until(() => server.hits.length === 2)
    expect(lastRead().asking?.()).toBeUndefined()

    server.intercept = down
    slow.release()
    void list.refreshHead()
    await until(() => lastRead().asking?.()?.error !== undefined)
    expect(lastRead().staleSince?.()).toBeGreaterThanOrEqual(loadedBy)
    expect(lastRead().hasData()).toBe(true)

    const again = gate()
    const before = server.hits.length
    server.intercept = () => again.hold()
    const asked = lastRead().retry(true)
    await until(() => server.hits.length === before + 1)
    expect(lastRead().error(), 'the attempt that was cut is not a failure').toBeUndefined()
    again.release()
    await asked
    expect([lastRead().error(), lastRead().asking?.(), list.status.value]).toEqual([undefined, undefined, 'success'])
  })

  test('the next page: «Повторить» cuts the silent request and brings the page once', async () => {
    const { list } = open()
    await list.refresh()
    const slow = gate()
    server.intercept = (url) => (url.searchParams.has('cursor') ? slow.hold() : undefined)
    void list.loadMore()
    await until(() => cursorHits() === 1)
    expect([lastRead().asking?.()?.error, lastRead().staleSince?.(), lastRead().hasData()]).toEqual([
      undefined,
      undefined,
      true,
    ])
    /* Not a person: the request has a deadline of its own. */
    await lastRead().retry(false)
    expect(cursorHits()).toBe(1)

    const again = gate()
    server.intercept = (url) => (url.searchParams.has('cursor') ? again.hold() : undefined)
    const asked = lastRead().retry(true)
    await until(() => cursorHits() === 2)
    slow.release()
    await settle()
    expect([list.status.value, list.failure.value, lastRead().error()], 'the request that was cut has no say').toEqual([
      'fetching-more',
      undefined,
      undefined,
    ])
    again.release()
    await asked
    expect(ids(list)).toEqual(numbers(1, 100))
    expect([list.status.value, cursorHits(), lastRead().asking?.()]).toEqual(['success', 2, undefined])
  })

  test('the page that names failures itself keeps this one too', () => {
    const { list } = open({ ownFailure: true })
    server.intercept = down
    void list.refresh()
    expect(lastRead().asking?.()).toBeUndefined()
  })
})

describe('сбой', () => {
  test('упавшая следующая страница — один запрос, дальше только по `retry()`', async () => {
    const { list } = open()
    await list.refresh()
    list.nearTop.value = false
    server.intercept = (url) => (url.searchParams.has('cursor') ? broken() : undefined)

    await list.loadMore()
    expect(list.status.value).toBe('error')
    expect(list.failure.value).toMatchObject({ kind: 'server', status: 500, text: 'Сломалось' })
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await list.loadMore()
    }
    /* A silent refresh while deep in the list updates rows but does not clear the load-more failure. */
    await list.refreshHead()
    await list.loadMore()
    expect(cursorHits()).toBe(1)
    expect(list.status.value).toBe('error')
    expect(ids(list)).toEqual(numbers(1, 50))

    await list.retry()
    expect(cursorHits()).toBe(2)
    server.intercept = undefined
    await list.retry()
    expect(ids(list)).toEqual(numbers(1, 100))
    expect(list.failure.value).toBeUndefined()
  })

  test('упавшая первая страница: строки прежней выборки не выдают себя за ответ, `retry()` читает заново', async () => {
    const { list, query } = open()
    await list.refresh()
    server.intercept = broken
    query.value = { status: 'open' }
    await until(() => list.status.value === 'error')
    expect(list.rows.value).toEqual([])
    expect(list.totalItems.value).toBeUndefined()
    expect(list.isEmpty.value, 'сбой — не «нет данных»').toBe(false)
    expect(list.failure.value?.status).toBe(500)

    server.intercept = undefined
    await list.retry()
    expect(list.status.value).toBe('success')
    expect(list.totalItems.value).toBe(200)
  })

  test('удачное тихое обновление снимает сбой первой страницы', async () => {
    const { list } = open()
    server.intercept = broken
    await list.refresh()
    expect(list.status.value).toBe('error')
    server.intercept = undefined
    list.nearTop.value = false

    await list.refreshHead()
    expect(list.status.value).toBe('success')
    expect(list.failure.value).toBeUndefined()
    expect(ids(list)).toEqual(numbers(1, 50))
  })

  test('упавшее тихое обновление и клик по пилюле молчат: строки и пилюля на месте', async () => {
    const { list } = open()
    await list.refresh()
    list.nearTop.value = false
    await insertOnTop(501, 1)
    await list.refreshHead()
    server.intercept = broken

    await list.applyPendingHead()
    expect(list.status.value).toBe('success')
    expect(list.pendingHeadCount.value).toBe(1)
    expect(ids(list)).toEqual(numbers(1, 50))
  })
})

const write = (statement: string) => server.db.$client.unsafe(statement)

describe('a quiet refresh reads the loaded rows anew', () => {
  const titleOf = (list: InfiniteRows<Item, Extra>, id: number) => list.rows.value.find((row) => row.id === id)?.title

  /** Which of rows 1…400 and 900 the list reports as gone. */
  function watchGone(list: InfiniteRows<Item, Extra>): number[] {
    const gone: number[] = []
    list.onRemoved((isGone) => {
      gone.push(...[...numbers(1, 400), 900].filter((id) => isGone({ id, title: '', status: '' })))
    })
    return gone
  }

  test('deep below the first portion an edit shows, and a deleted row goes and is reported', async () => {
    const { list } = open()
    const gone = watchGone(list)
    await loadPages(list, 2)
    list.nearTop.value = false
    await write("update tables_items set title = 'edited' where id = 80")
    await write('delete from tables_items where id = 90')

    await list.refreshHead()
    expect(titleOf(list, 80)).toBe('edited')
    expect(ids(list)).toEqual([...numbers(1, 89), ...numbers(91, 101)])
    expect([list.pendingHeadCount.value, list.totalItems.value, gone]).toEqual([0, 399, [90]])
    await readAll(list)
    expect(ids(list)).toEqual([...numbers(1, 89), ...numbers(91, 400)])
  })

  test('past one portion of 200 the rest is read by the cursor', async () => {
    const { list } = open()
    await loadPages(list, 6)
    list.nearTop.value = false
    await write("update tables_items set title = 'edited' where id = 260")
    await write('delete from tables_items where id = 250')
    const sent = server.hits.length

    await list.refreshHead()
    expect(server.hits.length - sent).toBe(2)
    expect(titleOf(list, 260)).toBe('edited')
    expect(ids(list)).toEqual([...numbers(1, 249), ...numbers(251, 301)])
  })

  test('rows that new ones pushed past the loaded depth are read too, not taken for deleted', async () => {
    const { list } = open()
    const gone = watchGone(list)
    await loadPages(list, 2)
    list.nearTop.value = false
    await insertOnTop(501, 5)
    await write('delete from tables_items where id = 100')

    await list.refreshHead()
    expect(ids(list)).toEqual([...numbers(1, 99), 101])
    expect([list.pendingHeadCount.value, gone]).toEqual([5, [100]])
  })

  /** 800 rows older than the 400 of the fixture, newest first. */
  async function addOlder(): Promise<number[]> {
    const older = numbers(1001, 1800)
    await server.db.insert(items).values(
      older.map((id) => ({
        id,
        ownerId: 'me',
        title: `old ${String(id)}`,
        status: 'open',
        amount: 1,
        updatedAt: new Date(Date.parse('2025-01-01T00:00:00Z') - id * 1000),
      })),
    )
    return older
  }

  test('past a thousand rows the rest is let go and read again by scrolling', async () => {
    const older = await addOlder()
    const { list } = open()
    const gone: number[] = []
    list.onRemoved((isGone) => gone.push(...[200, 1650, 1700].filter((id) => isGone({ id, title: '', status: '' }))))
    await loadPages(list, 22)
    list.nearTop.value = false
    await write('delete from tables_items where id in (200, 1650)')
    const sent = server.hits.length

    await list.refreshHead()
    expect(server.hits.length - sent).toBe(5)
    expect(list.rows.value.length).toBe(1000)
    expect(gone, 'rows past the depth are unread, not gone').toEqual([200])
    await readAll(list)
    expect(ids(list)).toEqual([...numbers(1, 199), ...numbers(201, 400), ...older.filter((id) => id !== 1650)])
  })

  test('a next page still on its way when a refresh lands is dropped: its cursor is gone with the rows', async () => {
    const older = await addOlder()
    const { list } = open()
    await loadPages(list, 22)
    list.nearTop.value = false
    const slow = gate()
    /* The portions of the refresh carry a `limit`; the next page does not. */
    server.intercept = (url) =>
      url.searchParams.has('cursor') && !url.searchParams.has('limit') ? slow.hold() : undefined
    const next = list.loadMore()
    await list.refreshHead()
    slow.release()
    await next
    server.intercept = undefined
    await readAll(list)
    expect(ids(list)).toEqual([...numbers(1, 400), ...older])
  })

  test('an endpoint that refuses a larger portion is asked by its ordinary pages, and is not asked for more again', async () => {
    const { list } = open()
    await loadPages(list, 2)
    list.nearTop.value = false
    server.intercept = (url) =>
      url.searchParams.has('limit') ? Response.json({ message: 'limit' }, { status: 400 }) : undefined
    const limits = async () => {
      server.hits.length = 0
      await list.refreshHead()
      return server.hits.map((url) => url.searchParams.has('limit'))
    }
    await write("update tables_items set title = 'edited' where id = 80")
    expect(await limits()).toEqual([true, false, false])
    expect(titleOf(list, 80)).toBe('edited')
    expect(ids(list)).toEqual(numbers(1, 100))
    expect([...directReads].at(-1)!.error()).toBeUndefined()
    expect(await limits()).toEqual([false, false])
  })

  test('a row that leaves the top announces no new one: a colleague’s delete and an own `removeRow`', async () => {
    const { list } = open()
    await list.refresh()
    list.nearTop.value = false
    await write('delete from tables_items where id = 10')
    await list.refreshHead()
    expect(server.hits.at(-1)?.searchParams.has('limit'), 'one page deep the refresh asks what it asked before').toBe(
      false,
    )
    expect(list.pendingHeadCount.value).toBe(0)
    expect(ids(list)).toEqual([...numbers(1, 9), ...numbers(11, 51)])

    await write('delete from tables_items where id = 20')
    list.removeRow((row) => row.id === 20)
    await list.refreshHead()
    expect(list.pendingHeadCount.value).toBe(0)
    expect(ids(list)).toEqual([...numbers(1, 9), ...numbers(11, 19), ...numbers(21, 52)])
  })

  test('`removeRow` tells who is gone, a row off the screen too', async () => {
    const { list } = open()
    await list.refresh()
    const gone = watchGone(list)
    list.removeRow((row) => row.id === 900)
    list.removeRow((row) => row.id === 2)
    expect(gone).toEqual([900, 2])
  })
})

const user = (id: string) => ({ cacheKey: () => id })

/** The endpoint's next response reads the DB, arrives only after `release()`; `server.late === undefined`: already read. */
function readBeforeWrite(): () => void {
  const slow = gate()
  server.late = () => {
    server.late = undefined
    return slow.hold()
  }
  return slow.release
}

describe('своя правка, пока ответ в пути', () => {
  test('изменённая строка не откатывается старым ответом: он отброшен, голова перечитана', async () => {
    const { list } = open()
    await list.refresh()
    const release = readBeforeWrite()
    const head = list.refreshHead()
    await until(() => server.late === undefined)

    await write("update tables_items set title = 'исправлена' where id = 1")
    list.updateRow((row) => row.id === 1, { title: 'исправлена' })
    release()
    await head
    expect(list.rows.value[0]?.title).toBe('исправлена')
    expect(server.hits.length).toBe(3)
  })

  test('убранная строка не возвращается, и клик по пилюле всё равно приводит к началу', async () => {
    const { list } = open()
    await list.refresh()
    const seq = list.scrollTopSeq.value
    const release = readBeforeWrite()
    const head = list.applyPendingHead()
    await until(() => server.late === undefined)

    await write('delete from tables_items where id = 1')
    list.removeRow((row) => row.id === 1)
    release()
    await head
    expect(ids(list)[0]).toBe(2)
    expect(list.totalItems.value).toBe(399)
    expect(list.scrollTopSeq.value).toBe(seq + 1)
  })

  test('добавленная во время загрузки строка не пропадает вместе с её старым ответом', async () => {
    const { list } = open()
    await list.refresh()
    const release = readBeforeWrite()
    const loading = list.refresh()
    await until(() => server.late === undefined)

    await insertOnTop(501, 1)
    list.addRow({ id: 501, title: 'новая 501', status: 'open' })
    release()
    await loading
    expect(ids(list).slice(0, 2)).toEqual([501, 1])
    expect(list.status.value).toBe('success')
    expect(list.totalItems.value).toBe(401)
  })
})

describe('скрытая вкладка', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const show = (state: 'visible' | 'hidden') => {
    page.visibilityState = state
    page.dispatchEvent(new Event('visibilitychange'))
  }

  beforeEach(() => {
    jest.useFakeTimers()
    Reflect.set(globalThis, 'document', page)
    page.visibilityState = 'visible'
  })
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'document')
  })

  test('обрыв, вкладку скрыли: повтор ждёт возврата, и срок в это время не идёт', async () => {
    const { list } = open()
    server.intercept = () => {
      server.intercept = undefined
      return new Response(null, { status: 503 })
    }
    const loading = list.refresh()
    show('hidden')
    await until(() => server.hits.length === 1)
    await settle()
    jest.advanceTimersByTime(120_000)
    await settle()
    expect(list.status.value).toBe('pending')

    show('visible')
    await loading
    expect(list.status.value).toBe('success')
    expect(server.hits.length).toBe(2)
  })

  test('события в скрытой вкладке запросов не шлют: одно обновление при возврате', async () => {
    page.visibilityState = 'hidden'
    const { list, scope } = open()
    await list.refresh()
    await insertOnTop(501, 1)
    for (let event = 0; event < 5; event += 1) void list.refreshHead()
    await settle()
    expect(server.hits.length, 'первая загрузка идёт и в скрытой с самого начала').toBe(1)

    show('visible')
    await until(() => ids(list)[0] === 501)
    show('hidden')
    show('visible')
    await settle()
    expect(server.hits.length, 'пропущенного не было — возврат не читает').toBe(2)

    /* Another first-page request has already brought what was missed. */
    show('hidden')
    void list.refreshHead()
    await list.applyPendingHead()
    show('visible')
    await settle()
    expect(server.hits.length).toBe(3)

    /* An event in the quiet window, and the tab was hidden before the window ended: it waits for the return.
       A return inside the window waits for its end. */
    list.updateRow((row) => row.id === 1, { title: 'моя' })
    void list.refreshHead()
    show('hidden')
    jest.advanceTimersByTime(700)
    await settle()
    expect(server.hits.length).toBe(3)
    list.suspendInvalidation(700)
    show('visible')
    await settle()
    expect(server.hits.length).toBe(3)
    jest.advanceTimersByTime(700)
    await until(() => server.hits.length === 4)

    show('hidden')
    void list.refreshHead()
    scope.stop()
    show('visible')
    await settle()
    expect(server.hits.length, 'слушатель снят вместе со списком').toBe(4)
  })

  test('drop: событие в окне выброшено, а отложенное и пропущенное до него — прочитано', async () => {
    const { list } = open()
    await list.refresh()
    list.suspendInvalidation(700, { drop: true })
    void list.refreshHead()
    jest.advanceTimersByTime(5000)
    await settle()
    expect(server.hits.length).toBe(1)

    list.suspendInvalidation(700)
    void list.refreshHead()
    list.suspendInvalidation(2000, { drop: true })
    jest.advanceTimersByTime(700)
    await until(() => server.hits.length === 2)

    jest.advanceTimersByTime(1300)
    void list.refreshHead()
    await until(() => server.hits.length === 3)
  })

  test('срок считает только время на экране', async () => {
    const { list } = open()
    server.intercept = () => new Promise<Response>(() => {})
    void list.refresh()
    await until(() => server.hits.length === 1)
    jest.advanceTimersByTime(15_000)
    show('hidden')
    jest.advanceTimersByTime(60_000)
    show('visible')
    jest.advanceTimersByTime(4999)
    await settle()
    expect(list.status.value).toBe('pending')

    jest.advanceTimersByTime(1)
    await until(() => list.status.value === 'error')
    expect(list.failure.value?.kind).toBe('timeout')
  })
})

describe('кеш первой страницы и правки строк', () => {
  test('свой ключ виден сразу и без запроса; чужой, без ключа и после очистки — нет', async () => {
    const first = open(user('u1'))
    await first.list.refresh()

    const again = open(user('u1'))
    expect(ids(again.list)).toEqual(numbers(1, 50))
    expect(again.list.totalItems.value).toBe(400)
    expect(again.list.status.value).toBe('idle')
    await again.list.loadMore()
    expect(server.hits.length, 'до своей загрузки догружать нечего').toBe(1)

    expect(ids(open(user('u2')).list)).toEqual([])
    expect(ids(open().list)).toEqual([])
    expect(ids(open({ ...user('u1'), query: () => ({ status: 'open' }) }).list), 'другая выборка').toEqual([])

    await again.list.refresh()
    expect(ids(again.list)).toEqual(numbers(1, 50))
    clearListCache()
    expect(ids(open(user('u1')).list)).toEqual([])
  })

  test('after a refresh of a deep list the memory holds one page, not the whole depth', async () => {
    const { list } = open(user('u1'))
    await loadPages(list, 4)
    list.nearTop.value = false
    await list.refreshHead()
    expect(ids(open(user('u1')).list)).toEqual(numbers(1, 50))
  })

  test('ответ не достаётся тому, кто вошёл или вышел, пока он ехал', async () => {
    let who: string | undefined = 'anna'
    const mine = { cacheKey: () => who }
    const { list } = open(mine)
    for (const next of ['boris', undefined]) {
      who = 'anna'
      clearListCache()
      const slow = gate()
      server.intercept = () => slow.hold()
      const loading = list.refresh()
      await until(() => server.intercept !== undefined && list.status.value === 'pending')
      /* In a neighboring tab someone else signed in, or the user signed out altogether, and here the cache has already been cleared. */
      who = next
      clearListCache()
      slow.release()
      await loading
      expect(ids(open(user('boris')).list), String(next)).toEqual([])
      expect(ids(open(user('anna')).list), String(next)).toEqual([])
    }
  })

  test('правка строк на экране идёт в кеш того, чьи это строки', async () => {
    let who = 'anna'
    const { list } = open({ cacheKey: () => who })
    await list.refresh()
    await open(user('boris')).list.refresh()
    who = 'boris'
    list.removeRow((row) => row.id === 1)
    expect(ids(open(user('boris')).list)[0]).toBe(1)
    expect(ids(open(user('anna')).list)[0]).toBe(2)
  })

  test('упавшая первая страница выбрасывает запись', async () => {
    const first = open(user('u1'))
    await first.list.refresh()
    server.intercept = () => Response.json({ message: 'нет' }, { status: 500 })
    await first.list.refresh()
    expect(ids(open(user('u1')).list)).toEqual([])
  })

  test('правки видны и на следующем заходе: изменить, убрать, добавить', async () => {
    const { list } = open(user('u1'))
    await list.refresh()

    list.updateRow((row) => row.id === 1, { title: 'исправлена' })
    list.removeRow((row) => row.id === 2)
    list.addRow({ id: 900, title: 'добавлена', status: 'open' })
    expect(ids(list).slice(0, 3)).toEqual([900, 1, 3])
    expect(list.totalItems.value).toBe(400)

    const next = open(user('u1')).list
    expect(ids(next).slice(0, 3)).toEqual([900, 1, 3])
    expect(next.rows.value[1]?.title).toBe('исправлена')
    expect(next.totalItems.value).toBe(400)

    /* At the end of a list that has more pages: the row doesn't get into the first cache page. */
    list.addRow({ id: 901, title: 'в конец', status: 'open' }, 'end')
    expect(ids(list).at(-1)).toBe(901)
    expect(ids(open(user('u1')).list)).not.toContain(901)
  })

  test('добавленная строка, которую уже принесло обновление, не двоится', async () => {
    const { list } = open()
    await list.refresh()
    list.addRow({ id: 1, title: 'ответ на запись', status: 'open' })
    expect(ids(list)).toEqual(numbers(1, 50))
    expect(list.rows.value[0]?.title).toBe('ответ на запись')
    expect(list.totalItems.value).toBe(400)
  })

  test('событие в окне тишины после своей правки не теряется, а выполняется в конце окна', async () => {
    jest.useFakeTimers()
    const { list, scope } = open()
    await list.refresh()
    list.updateRow((row) => row.id === 1, { title: 'моя' })
    /* Someone else's edit in the same window: it can't be told apart from the echo of our own. */
    await insertOnTop(501, 1)
    void list.refreshHead()
    void list.refreshHead()
    jest.advanceTimersByTime(500)
    /* A second edit of our own extends the window. */
    list.updateRow((row) => row.id === 2, { title: 'тоже моя' })
    jest.advanceTimersByTime(699)
    await settle()
    expect(server.hits.length).toBe(1)

    jest.advanceTimersByTime(1)
    await until(() => ids(list)[0] === 501)
    await settle()
    expect(server.hits.length, 'два события окна — один запрос').toBe(2)

    list.suspendInvalidation(60_000)
    void list.refreshHead()
    await list.applyPendingHead()
    expect(server.hits.length, 'клик по пилюле окна не ждёт').toBe(3)
    jest.advanceTimersByTime(60_000)
    await settle()
    expect(server.hits.length, 'клик и так принёс отложенное').toBe(3)

    list.suspendInvalidation(60_000)
    void list.refreshHead()
    scope.stop()
    jest.advanceTimersByTime(60_000)
    await settle()
    expect(server.hits.length, 'после ухода отложенное не выполняется').toBe(3)
  })
})

test('пресет уезжает токеном, а границы считает сервер: «сегодня» — записи сегодняшнего дня зоны', async () => {
  const now = Date.now()
  await server.db.insert(items).values(
    [now, now - 48 * 3_600_000].map((at, index) => ({
      id: 601 + index,
      ownerId: 'me',
      title: 'по дате',
      status: 'open',
      amount: 1,
      updatedAt: new Date(at),
    })),
  )
  const { list } = open({ query: () => ({ datePreset: 'today', tz: 'Europe/Minsk' }) })
  await list.refresh()
  expect(ids(list)).toEqual([601])
  expect(server.hits[0]?.searchParams.get('datePreset')).toBe('today')
  expect(server.hits[0]?.searchParams.has('dateFrom')).toBe(false)
})
