import { afterAll, beforeAll, beforeEach, describe, expect, mock, setDefaultTimeout, test } from 'bun:test'

import { SQL } from 'bun'
import { sql } from 'drizzle-orm'
import { drizzle as overBun } from 'drizzle-orm/bun-sql'
import { drizzle as overPostgresJs, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { type H3Event, HTTPError, mockEvent, setCookie } from 'nitro/h3'
import postgres from 'postgres'

import { conflictAppError, createAppError, notFoundAppError } from '../../src/errors/server.ts'
import { createOperations, operationKey, type Operations } from '../../src/operations/index.ts'
import { operationsSchema } from '../../src/operations/migrate.ts'
import { until } from '../jobs/until.ts'
import { openCommitCut } from './commit-cut.ts'
import { openOperationsDatabase, type OperationsTestDatabase } from './database.ts'

/* Real Postgres and h3 events; the "other pod" is a second `createOperations` on its own pool. */

setDefaultTimeout(30_000)

let database: OperationsTestDatabase
let secondPool: postgres.Sql
let one: Operations<PostgresJsDatabase>
let two: Operations<PostgresJsDatabase>
/* How many times the key row was read: only a caller that found the key taken reads it. */
let reads = 0
const logger = {
  logQuery(query: string) {
    if (query.startsWith('select') && query.includes('nuxt_stack_operations')) reads += 1
  },
}
/** Waits until the repeats start waiting for the first attempt. */
const repeatsWaiting = (count = 1) => until('повтор ждёт', async () => (reads >= count ? true : undefined))
/** Waits until the repeat's insert blocks on the unique index. */
const blockedOnIndex = () =>
  until('повтор на индексе', async () => {
    const [row] = await database.client<Array<{ blocked: boolean }>>`
      select exists (select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock') as blocked`
    return row!.blocked ? true : undefined
  })

beforeAll(async () => {
  database = await openOperationsDatabase(84)
  secondPool = postgres(database.url, { max: 5, prepare: false, onnotice: () => {} })
  await database.client`drop table if exists items`
  await database.client`create table items (id serial primary key, name text not null)`
})
afterAll(async () => {
  await secondPool.end({ timeout: 5 })
  await database.close()
})
beforeEach(async () => {
  await database.client`truncate nuxt_stack_operations.operations, items restart identity`
  reads = 0
  one = createOperations({ db: overPostgresJs({ client: database.pool, logger }) })
  two = createOperations({ db: overPostgresJs({ client: secondPool, logger }) })
})

interface Sent {
  key?: string | null
  path?: string
  body?: unknown
  headers?: Record<string, string>
}

/** A POST with a key, as the browser sends it: with `content-length`. */
function post({ key = 'key-1', path = '/api/orders', body, headers = {} }: Sent = {}): H3Event {
  const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  return mockEvent(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      ...(key !== null && { 'idempotency-key': key }),
      ...(text !== undefined && {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(text)),
      }),
      ...headers,
    },
    body: text,
  })
}

/** An event made from the request alone: this is how the projects' unit tests build it. */
const bareEvent = (key: string, path = '/api/orders') => ({
  req: new Request(`http://localhost${path}`, { method: 'POST', headers: { 'idempotency-key': key } }),
  res: { headers: new Headers() },
})

interface Row {
  state: string
  result: unknown
  failure: unknown
  bodyHash: string | null
}

const rows = async () => [
  ...(await database.client<Row[]>`
    select state, result, failure, body_hash as "bodyHash" from nuxt_stack_operations.operations order by created_at`),
]

const itemNames = async () => {
  const items = await database.client<Array<{ name: string }>>`select name from items order by id`
  return items.map((item) => item.name)
}

const insertItem = async (name: string): Promise<number> => {
  const [item] = await database.client<Array<{ id: number }>>`insert into items (name) values (${name}) returning id`
  return item!.id
}

const itemById = async (id: number) => {
  const [item] = await database.client<Array<{ id: number; name: string }>>`select * from items where id = ${id}`
  return item
}

/** Did the server mark the refusal as the key's outcome: without the mark the tab retries with the same key. */
const isOutcome = (event: H3Event) => event.res.errHeaders.get('x-operation-outcome') === 'final'

/** Waits until the first attempt claims the key. */
const claimed = () => until('занятый ключ', async () => ((await rows()).length > 0 ? true : undefined))

/** The endpoint's refusal: status, code, text. */
async function refusalOf(work: Promise<unknown>) {
  try {
    await work
  } catch (error) {
    if (!(error instanceof HTTPError)) throw error
    return { status: error.status, message: error.message, data: error.data }
  }
  throw new Error('ожидали отказ')
}

/* Work that the test holds for as long as it needs. */
function held<T>(value: T) {
  const gate = Promise.withResolvers<void>()
  const state = { runs: 0, release: () => gate.resolve() }
  return {
    state,
    run: async () => {
      state.runs += 1
      await gate.promise
      return value
    },
  }
}

/** Writes of an endpoint that specified the body in `body` and of one that did not. */
const named = (body: unknown, parsed: unknown = body) =>
  one.runOnce(post({ body }), { userId: 'u1', body: parsed, run: () => insertItem('один') })
const unnamed = (body: unknown) =>
  one.runOnce(post({ key: 'key-2', body }), { userId: 'u1', run: () => insertItem('два') })
/** A body with a secret that the endpoint does not name in `body`. */
const sent = (password: string) => post({ body: { host: 'a', password } })

/** An upload with the given boundary and body length. */
const upload = (boundary: string, length: number) =>
  one.runOnce(
    post({ headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': `${length}` } }),
    { userId: 'u1', run: async () => 'файл', reply: (ref: string) => ref },
  )

describe('ключ', () => {
  test('без ключа — `run` и `reply` подряд, строк нет', async () => {
    let runs = 0
    const call = () =>
      one.runOnce(post({ key: null }), {
        userId: 'u1',
        run: async () => (runs += 1),
        reply: (ref: number) => `ответ ${ref}`,
      })
    expect([await call(), await call()]).toEqual(['ответ 1', 'ответ 2'])
    expect(await one.runOnce(post({ key: null }), { userId: 'u1', run: async () => 'как есть' })).toBe('как есть')
    expect(await rows()).toEqual([])
  })

  test('событие, собранное руками, без `url` и `errHeaders`: ключ работает, негодный — 400, а не TypeError', async () => {
    const options = { userId: 'u1', run: () => insertItem('руками'), reply: (id: number) => id }
    const first = await one.runOnce(bareEvent('hand'), options)
    expect(await one.runOnce(bareEvent('hand'), options)).toBe(first)
    expect(await one.runOnce(bareEvent('hand', '/api/other'), options)).not.toBe(first)

    const long = bareEvent('k'.repeat(201))
    expect(() => operationKey(long)).toThrow('Негодный ключ операции')
    expect(long.res.headers.get('x-operation-outcome')).toBe('final')
  })

  test('`operationKey` отдаёт заголовок, слишком длинный — 400', async () => {
    expect(operationKey(post({ key: 'abc' }))).toBe('abc')
    expect(operationKey(post({ key: null }))).toBeUndefined()
    const long = () => operationKey(post({ key: 'x'.repeat(201) }))
    expect(long).toThrow('Негодный ключ операции')
  })

  test('чужой ключ ничего не вернёт; другой маршрут — другое действие', async () => {
    const run = (userId: string, path: string, name: string) =>
      one.runOnce(post({ path }), { userId, run: () => insertItem(name), reply: itemById })
    expect(await run('u1', '/api/orders', 'первый')).toMatchObject({ name: 'первый' })
    expect(await run('u2', '/api/orders', 'чужой')).toMatchObject({ name: 'чужой' })
    expect(await run('u1', '/api/items/2', 'другой')).toMatchObject({ name: 'другой' })
    expect(await run('u1', '/api/orders?draft=1', 'с запросом')).toMatchObject({ name: 'с запросом' })
    expect(await two.replayOperation(post(), { userId: 'u3', reply: itemById })).toBeUndefined()
  })

  test('тот же ключ с другим телом — 409', async () => {
    await named({ sum: 1 })
    /* Same length: only the hash tells them apart. */
    expect(await refusalOf(named({ sum: 2 }))).toEqual({
      status: 409,
      message: 'Под этим ключом уже отправляли другие данные',
      data: { code: 'OPERATION_KEY_REUSED' },
    })
    /* The endpoint did not pass the body: the length tells them apart. */
    await unnamed({ sum: 1 })
    expect(await refusalOf(unnamed({ sum: 100 }))).toMatchObject({ data: { code: 'OPERATION_KEY_REUSED' } })
    expect(await itemNames()).toEqual(['один', 'два'])
    /* The hash is stored, not the body. */
    expect(JSON.stringify(await rows())).not.toContain('sum')
  })

  test('ручка назвала тело сама — длина настоящего в базу не идёт: в нём может быть секрет, а по длине он виден', async () => {
    const run = mock(async () => 'ok')
    await one.runOnce(sent('short'), { userId: 'u1', body: { host: 'a' }, run, reply: (ref) => ref })
    const [stored] = await database.client`select body_length, body_hash from nuxt_stack_operations.operations`
    expect(stored).toEqual({ body_length: null, body_hash: expect.any(String) })

    /* What was named is compared: a different secret is the same action, a different `host` is not. */
    expect(
      await one.runOnce(sent('much-longer'), { userId: 'u1', body: { host: 'a' }, run, reply: (ref) => ref }),
    ).toBe('ok')
    const other = one.runOnce(sent('short'), { userId: 'u1', body: { host: 'b' }, run, reply: (ref) => ref })
    await expect(other).rejects.toMatchObject({ data: { code: 'OPERATION_KEY_REUSED' } })
    expect(run).toHaveBeenCalledTimes(1)
  })

  test('multipart: разделитель другой длины — не другое тело, той же — сверяется длина', async () => {
    await upload('----geckoformboundary1234', 1000)
    expect(await upload('----geckoformboundary123', 997)).toBe('файл')
    expect(await upload('----geckoformboundary5678', 1000)).toBe('файл')
    expect(await refusalOf(upload('----geckoformboundary5678', 1001))).toMatchObject({
      data: { code: 'OPERATION_KEY_REUSED' },
    })
  })
})

async function refuse(): Promise<never> {
  throw conflictAppError('Занято')
}

describe('runOnce', () => {
  test.each<[string, () => Operations<PostgresJsDatabase>]>([
    ['на том же поде', () => one],
    ['на другом поде', () => two],
  ])('повтор %s во время работы ждёт первую и получает её ответ, работа одна', async (_name, pod) => {
    let runs = 0
    const work = held(0)
    const options = {
      userId: 'u1',
      run: async () => {
        await work.run()
        runs += 1
        return insertItem('заказ')
      },
      reply: itemById,
    }
    const first = one.runOnce(post(), options)
    await claimed()
    const second = pod().runOnce(post(), options)
    await repeatsWaiting()
    work.state.release()
    const answers = await Promise.all([first, second])
    expect(answers).toEqual([
      { id: 1, name: 'заказ' },
      { id: 1, name: 'заказ' },
    ])
    expect(runs).toBe(1)
  })

  test('поздний повтор собирает ответ заново; в строке только то, что вернул `run`', async () => {
    const options = { userId: 'u1', run: () => insertItem('заказ'), reply: itemById }
    await one.runOnce(post(), options)
    await database.client`update items set name = 'переименован'`
    expect(await two.runOnce(post(), options)).toEqual({ id: 1, name: 'переименован' })
    expect(await rows()).toMatchObject([{ state: 'done', result: { ref: 1 }, failure: null }])
  })

  test.each(['во время работы', 'после неё'])(
    'отказ первой попытки повтор получает тем же статусом, кодом и текстом — %s',
    async (moment) => {
      let runs = 0
      const work = held(0)
      const run = async () => {
        await work.run()
        runs += 1
        throw conflictAppError('Недостаточно средств', { code: 'NO_FUNDS', details: { balance: 1 } })
      }
      const first = refusalOf(one.runOnce(post(), { userId: 'u1', run }))
      await claimed()
      let second: Promise<unknown>
      if (moment === 'во время работы') {
        second = refusalOf(two.runOnce(post(), { userId: 'u1', run }))
        await repeatsWaiting()
        work.state.release()
      } else {
        work.state.release()
        await first
        second = refusalOf(two.runOnce(post(), { userId: 'u1', run }))
      }
      expect(await first).toMatchObject({ status: 409, data: { code: 'NO_FUNDS', details: { balance: 1 } } })
      expect(await second).toEqual({ status: 409, message: 'Недостаточно средств', data: { code: 'NO_FUNDS' } })
      expect(runs).toBe(1)
    },
  )

  test('неожиданный сбой повтор получает как 500 без его текста и не выполняет заново', async () => {
    let runs = 0
    const run = async () => {
      runs += 1
      throw new Error('password=secret')
    }
    await expect(one.runOnce(post(), { userId: 'u1', run })).rejects.toThrow('password=secret')
    const repeat = await refusalOf(two.runOnce(post(), { userId: 'u1', run }))
    expect(repeat).toEqual({
      status: 500,
      message: 'Произошла внутренняя ошибка. Попробуйте позже.',
      data: { code: 'INTERNAL_ERROR' },
    })
    expect(runs).toBe(1)
    expect(JSON.stringify(await rows())).not.toContain('secret')
  })

  test('повтор на том же поде получает отказ, а не саму ошибку первой попытки', async () => {
    const work = held(0)
    const run = async () => {
      await work.run()
      throw new Error('password=secret')
    }
    const first = one.runOnce(post(), { userId: 'u1', run }).catch((error: unknown) => error)
    await claimed()
    const second = refusalOf(one.runOnce(post(), { userId: 'u1', run }))
    await repeatsWaiting()
    work.state.release()
    expect(await second).toMatchObject({ status: 500, data: { code: 'INTERNAL_ERROR' } })
    expect(await first).toBeInstanceOf(Error)
  })

  test('без `reply` ответ в базу не пишется: заставший первую получает его из памяти, поздний — 409', async () => {
    const work = held({ privateKey: 'только-один-раз' })
    const options = { userId: 'u1', run: work.run }
    const first = one.runOnce(post(), options)
    await claimed()
    const second = one.runOnce(post(), options)
    const otherPod = refusalOf(two.runOnce(post(), options))
    await repeatsWaiting(2)
    work.state.release()
    expect(await Promise.all([first, second])).toEqual([
      { privateKey: 'только-один-раз' },
      { privateKey: 'только-один-раз' },
    ])
    const done = { status: 409, message: 'Действие уже выполнено', data: { code: 'OPERATION_DONE' } }
    expect(await otherPod).toEqual(done)
    expect(await refusalOf(one.runOnce(post(), options))).toEqual(done)
    expect(work.state.runs).toBe(1)
    expect(await rows()).toMatchObject([{ state: 'done', result: null }])
  })

  test('cookie первой попытки повтору не отдаются', async () => {
    const first = post()
    await one.runOnce(first, {
      userId: 'u1',
      run: async () => {
        setCookie(first, 'session', 'secret')
        return 1
      },
      reply: (ref: number) => ref,
    })
    const second = post()
    await two.runOnce(second, { userId: 'u1', run: async () => 2, reply: (ref: number) => ref })
    expect(first.res.headers.getSetCookie()).toHaveLength(1)
    expect(second.res.headers.getSetCookie()).toEqual([])
  })

  test('дольше `waitMs` — 409 «ещё выполняется», потом тот же ключ получает ответ', async () => {
    const work = held('готово')
    const options = { userId: 'u1', run: work.run, reply: (ref: string) => ref }
    const first = one.runOnce(post(), options)
    await claimed()
    /* The wait deadline is real: it is what is being tested. */
    for (const pod of [one, two]) {
      const started = performance.now()
      expect(await refusalOf(pod.runOnce(post(), { ...options, waitMs: 400 }))).toEqual({
        status: 409,
        message: 'Это действие ещё выполняется, подождите',
        data: { code: 'OPERATION_RUNNING' },
      })
      /* Timers have a clock of their own and may fire a moment early by this one. */
      expect(performance.now() - started).toBeGreaterThan(390)
      expect(performance.now() - started).toBeLessThan(1_500)
    }
    work.state.release()
    await first
    expect(await two.runOnce(post(), options)).toBe('готово')
  })

  test('идущая попытка подаёт признак жизни; замолчавшая — 409 «неизвестно», а не второй запуск', async () => {
    const work = held('готово')
    const first = one.runOnce(post(), { userId: 'u1', run: work.run })
    await claimed()
    await database.client`update nuxt_stack_operations.operations set heartbeat_at = now() - interval '1 hour'`
    /* A beat every three seconds by the real clock: the database compares them, fake timers won't move it. */
    await until('удар сердца', async () => {
      const [row] = await database.client<Array<{ fresh: boolean }>>`
        select heartbeat_at > now() - interval '5 seconds' as fresh from nuxt_stack_operations.operations`
      return row!.fresh ? true : undefined
    })
    expect(await refusalOf(two.runOnce(post(), { userId: 'u1', run: work.run, waitMs: 200 }))).toMatchObject({
      data: { code: 'OPERATION_RUNNING' },
    })
    work.state.release()
    await first

    /* The row of a pod that died: the beats have stopped, there is no outcome. */
    await database.client`
      update nuxt_stack_operations.operations set state = 'running', heartbeat_at = now() - interval '20 seconds'`
    let reran = false
    expect(await refusalOf(two.runOnce(post(), { userId: 'u1', run: async () => (reran = true) }))).toEqual({
      status: 409,
      message: 'Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять',
      data: { code: 'OPERATION_UNKNOWN' },
    })
    expect(reran).toBe(false)
  })

  test('`reply` первой попытки видит то же, что увидит повтор', async () => {
    const seen: unknown[] = []
    const options = {
      userId: 'u1',
      run: async () => ({ at: new Date(0), ids: ['1', '"2"'], none: null }),
      reply: (ref: { at: Date; ids: string[]; none: null }) => {
        seen.push(ref)
        return 'ok'
      },
    }
    await one.runOnce(post(), options)
    await two.runOnce(post(), options)
    const stored = { at: '1970-01-01T00:00:00.000Z', ids: ['1', '"2"'], none: null }
    expect(seen).toEqual([stored, stored])
  })

  test('Bun.SQL под drizzle: значение и отказ читаются такими же', async () => {
    const client = new SQL(database.url, { max: 3 })
    const pod = createOperations({ db: overBun({ client }) })
    try {
      const options = { userId: 'u1', run: async () => 'строка', reply: (ref: string) => [ref] }
      expect(await pod.runOnce(post(), options)).toEqual(['строка'])
      expect(await two.runOnce(post(), options)).toEqual(['строка'])
      expect(await pod.runOnce(post(), options)).toEqual(['строка'])
      const busy = () => pod.runOnce(post({ key: 'key-2' }), { userId: 'u1', run: refuse })
      await expect(busy()).rejects.toThrow('Занято')
      expect(await refusalOf(busy())).toMatchObject({
        data: { code: 'CONFLICT' },
      })
    } finally {
      await client.close()
    }
  })

  test('строки старше суток удаляются, когда занимают ключ', async () => {
    await database.client`
      insert into nuxt_stack_operations.operations (user_id, route, key, boundary_length, state, created_at)
      values ('u1', 'POST /old', 'old', 0, 'done', now() - interval '25 hours'),
             ('u1', 'POST /fresh', 'fresh', 0, 'done', now() - interval '23 hours')`
    await one.runOnce(post(), { userId: 'u1', run: async () => 1 })
    const left = await database.client<Array<{ key: string }>>`
      select key from nuxt_stack_operations.operations order by key`
    expect(left.map((row) => row.key)).toEqual(['fresh', 'key-1'])
  })
})

describe('replayOperation', () => {
  test('ключа нет или он свободен — `undefined`', async () => {
    expect(await one.replayOperation(post({ key: null }), { userId: 'u1' })).toBeUndefined()
    expect(await one.replayOperation(post(), { userId: 'u1' })).toBeUndefined()
  })

  test('готовый итог отдаётся, не читая тела; идущей попытки — дожидается', async () => {
    const body = 'x'.repeat(1000)
    const work = held(7)
    const first = one.runOnce(post({ body }), { userId: 'u1', run: work.run, reply: (ref: number) => ref })
    await claimed()
    const waiting = post({ body })
    const repeat = two.replayOperation(waiting, { userId: 'u1', reply: (ref: number) => ref * 2 })
    /* The first read is "is there a row", the second is already the wait. */
    await repeatsWaiting(2)
    work.state.release()
    expect([await first, await repeat]).toEqual([7, 14])
    expect(waiting.req.bodyUsed).toBe(false)
    expect(await refusalOf(two.replayOperation(post({ body: 'xx' }), { userId: 'u1' }))).toMatchObject({
      data: { code: 'OPERATION_KEY_REUSED' },
    })
  })
})

/** Three paths to the response for a claimed key: the first attempt, a late repeat and `replayOperation`. */
async function refusedThrice(reply: (ref: number) => Promise<unknown>, message: string): Promise<boolean[]> {
  const options = { userId: 'u1', run: () => insertItem('заказ'), reply }
  const [first, late, early] = [post(), post(), post()]
  await expect(one.runOnce(first, options)).rejects.toThrow(message)
  await expect(two.runOnce(late, options)).rejects.toThrow(message)
  await expect(two.replayOperation(early, { userId: 'u1', reply })).rejects.toThrow(message)
  return [first, late, early].map(isOutcome)
}

async function goneReply(): Promise<never> {
  throw notFoundAppError('Запись удалена')
}

async function busyReply(): Promise<never> {
  throw createAppError({ statusCode: 503, message: 'База занята' })
}

describe('что отпускает ключ', () => {
  test.each<[string, () => Error]>([
    ['отказ', () => conflictAppError('Склад пуст')],
    ['сбой без отказа — повтор получил бы только тот же 500', () => new Error('чужой API упал')],
  ])('сорвавшийся `run`, %s: исход ключа на любом пути', async (_name, failure) => {
    const work = held(0)
    const run = async () => {
      await work.run()
      throw failure()
    }
    const [first, samePod, otherPod, late, early] = [post(), post(), post(), post(), post()]
    const attempts = [one.runOnce(first, { userId: 'u1', run }).catch(() => undefined)]
    await claimed()
    attempts.push(
      one.runOnce(samePod, { userId: 'u1', run }).catch(() => undefined),
      two.runOnce(otherPod, { userId: 'u1', run }).catch(() => undefined),
    )
    await repeatsWaiting(2)
    work.state.release()
    await Promise.all(attempts)
    await expect(two.runOnce(late, { userId: 'u1', run })).rejects.toThrow()
    await expect(two.replayOperation(early, { userId: 'u1' })).rejects.toThrow()
    expect([first, samePod, otherPod, late, early].map(isOutcome)).toEqual([true, true, true, true, true])
    expect(work.state.runs).toBe(1)
  })

  test('нарочный отказ `reply` — исход: работа за ключом сделана, и с ним он повторялся бы', async () => {
    expect(await refusedThrice(goneReply, 'Запись удалена')).toEqual([true, true, true])
  })

  test('сбой `reply` — не исход, и тот же ключ потом получает ответ', async () => {
    let broken = true
    const reply = async (id: number) => {
      if (broken) throw new Error('соединение умерло')
      return itemById(id)
    }
    expect(await refusedThrice(reply, 'соединение умерло')).toEqual([false, false, false])
    broken = false
    const options = { userId: 'u1', run: () => insertItem('второй'), reply }
    expect(await two.runOnce(post(), options)).toEqual({ id: 1, name: 'заказ' })
    expect(await itemNames()).toEqual(['заказ'])
  })

  test('нарочный 5xx `reply` — тоже не исход', async () => {
    expect(await refusedThrice(busyReply, 'База занята')).toEqual([false, false, false])
  })

  test('сделано без `reply` и неизвестный исход мёртвой попытки — исходы: иначе этот `input` не отправить никогда', async () => {
    const options = { userId: 'u1', run: async () => 'секрет' }
    await one.runOnce(post(), options)
    const late = post()
    expect(await refusalOf(one.runOnce(late, options))).toMatchObject({ data: { code: 'OPERATION_DONE' } })
    await database.client`
      update nuxt_stack_operations.operations set state = 'running', heartbeat_at = now() - interval '20 seconds'`
    const dead = post()
    expect(await refusalOf(two.runOnce(dead, options))).toMatchObject({ data: { code: 'OPERATION_UNKNOWN' } })
    expect([late, dead].map(isOutcome)).toEqual([true, true])
  })

  test('строки под ждущим повтором не стало — тоже исход', async () => {
    const work = held(1)
    const first = one.runOnce(post(), { userId: 'u1', run: work.run })
    await claimed()
    const waiting = post()
    const second = refusalOf(two.runOnce(waiting, { userId: 'u1', run: work.run }))
    await repeatsWaiting()
    await database.client`delete from nuxt_stack_operations.operations`
    expect(await second).toMatchObject({ data: { code: 'OPERATION_UNKNOWN' } })
    expect(isOutcome(waiting)).toBe(true)
    work.state.release()
    await first
  })

  test('другое тело под ключом — исход, когда первая кончилась или замолчала, а не пока она идёт', async () => {
    const work = held(1)
    const send = (pod: Operations<PostgresJsDatabase>, event: H3Event) =>
      pod.runOnce(event, { userId: 'u1', run: work.run })
    const other = () => post({ body: { sum: 100 } })
    const first = send(one, post({ body: { sum: 1 } }))
    await claimed()
    const [during, silent, after] = [other(), other(), other()]
    await expect(send(two, during)).rejects.toThrow('другие данные')
    work.state.release()
    await first
    await expect(send(two, after)).rejects.toThrow('другие данные')
    await database.client`
      update nuxt_stack_operations.operations set state = 'running', heartbeat_at = now() - interval '20 seconds'`
    await expect(send(two, silent)).rejects.toThrow('другие данные')
    expect([during, after, silent].map(isOutcome)).toEqual([false, true, true])
  })

  test('негодный ключ — исход', () => {
    const event = post({ key: 'x'.repeat(201) })
    expect(() => operationKey(event)).toThrow('Негодный ключ операции')
    expect(isOutcome(event)).toBe(true)
  })

  test('«ещё выполняется», занять или прочитать ключ не вышло — не исход', async () => {
    const work = held(1)
    const first = one.runOnce(post(), { userId: 'u1', run: work.run })
    await claimed()
    const waiting = post()
    await expect(two.runOnce(waiting, { userId: 'u1', run: work.run, waitMs: 100 })).rejects.toThrow('выполняется')
    work.state.release()
    await first

    const closed = postgres(database.url, { max: 1, onnotice: () => {} })
    await closed.end()
    const pod = createOperations({ db: overPostgresJs({ client: closed }) })
    const [claim, replay] = [post(), post()]
    await expect(pod.runOnce(claim, { userId: 'u1', run: work.run })).rejects.toThrow()
    await expect(pod.replayOperation(replay, { userId: 'u1' })).rejects.toThrow()
    expect([waiting, claim, replay].map(isOutcome)).toEqual([false, false, false])
  })

  test('значение `run`, которое не записать, — не исход: работа уже сделана', async () => {
    const gate = Promise.withResolvers<void>()
    let runs = 0
    const options = {
      userId: 'u1',
      run: async () => {
        runs += 1
        await gate.promise
        return 1n
      },
      reply: String,
    }
    const [first, second] = [post(), post()]
    const attempts = [expect(one.runOnce(first, options)).rejects.toThrow('BigInt')]
    await claimed()
    attempts.push(expect(one.runOnce(second, options)).rejects.toThrow('Произошла внутренняя ошибка'))
    await repeatsWaiting()
    gate.resolve()
    await Promise.all(attempts)
    expect([first, second].map(isOutcome)).toEqual([false, false])
    expect(runs).toBe(1)
  })
})

describe('runOnceInTransaction', () => {
  type Tx = Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0]

  const insertIn = async (tx: Tx, name: string): Promise<number> => {
    const [item] = await tx.execute<{ id: number }>(sql`insert into items (name) values (${name}) returning id`)
    return item!.id
  }

  test('ключ и работа — одна транзакция, повтор собирает ответ из записи', async () => {
    let seen: string | undefined
    const options = {
      userId: 'u1',
      run: async (tx: Tx) => {
        /* The key wait deadline does not apply to the locks of the work itself. */
        const [setting] = await tx.execute<{ lock_timeout: string }>(sql`show lock_timeout`)
        seen = setting?.lock_timeout
        return insertIn(tx, 'платёж')
      },
      reply: itemById,
    }
    expect(await one.runOnceInTransaction(post(), options)).toEqual({ id: 1, name: 'платёж' })
    expect(await two.runOnceInTransaction(post(), options)).toEqual({ id: 1, name: 'платёж' })
    expect(await itemNames()).toEqual(['платёж'])
    expect(seen).toBe('0')
    expect(await rows()).toMatchObject([{ state: 'done', result: { ref: 1 } }])
  })

  test.each<[string, () => Operations<PostgresJsDatabase>]>([
    ['на том же поде', () => one],
    ['на другом поде', () => two],
  ])('одновременный повтор %s ждёт на уникальном индексе, работа одна', async (_name, pod) => {
    const gate = Promise.withResolvers<void>()
    let runs = 0
    const options = {
      userId: 'u1',
      run: async (tx: Tx) => {
        runs += 1
        const id = await insertIn(tx, 'платёж')
        await gate.promise
        return id
      },
      reply: itemById,
    }
    const first = one.runOnceInTransaction(post(), options)
    await until('первая в транзакции', async () => (runs === 1 ? true : undefined))
    const second = pod().runOnceInTransaction(post(), options)
    await blockedOnIndex()
    expect(runs).toBe(1)
    gate.resolve()
    expect(await Promise.all([first, second])).toEqual([
      { id: 1, name: 'платёж' },
      { id: 1, name: 'платёж' },
    ])
    expect(runs).toBe(1)
  })

  test('откатившаяся первая попытка не держит ключ: повтор выполняет сам', async () => {
    const gate = Promise.withResolvers<void>()
    let runs = 0
    const options = {
      userId: 'u1',
      run: async (tx: Tx) => {
        runs += 1
        const id = await insertIn(tx, `попытка ${runs}`)
        if (runs === 1) {
          await gate.promise
          throw conflictAppError('Курс изменился')
        }
        return id
      },
    }
    const first = refusalOf(one.runOnceInTransaction(post(), options))
    await until('первая в транзакции', async () => (runs === 1 ? true : undefined))
    const second = one.runOnceInTransaction(post(), options)
    await blockedOnIndex()
    gate.resolve()
    expect(await first).toMatchObject({ status: 409, message: 'Курс изменился' })
    expect(await second).toBe(2)
    expect(await itemNames()).toEqual(['попытка 2'])
    expect(await rows()).toMatchObject([{ state: 'done' }])
  })

  test('дольше `waitMs` на индексе — 409 «ещё выполняется»', async () => {
    const gate = Promise.withResolvers<void>()
    let started = false
    const first = one.runOnceInTransaction(post(), {
      userId: 'u1',
      run: async () => {
        started = true
        await gate.promise
      },
    })
    await until('первая в транзакции', async () => (started ? true : undefined))
    const before = performance.now()
    expect(
      await refusalOf(two.runOnceInTransaction(post(), { userId: 'u1', waitMs: 500, run: async () => undefined })),
    ).toMatchObject({ status: 409, data: { code: 'OPERATION_RUNNING' } })
    expect(performance.now() - before).toBeLessThan(1_500)
    gate.resolve()
    await first
  })

  test('без `reply` заставший первую получает её ответ из памяти, поздний — 409', async () => {
    const gate = Promise.withResolvers<void>()
    let runs = 0
    const options = {
      userId: 'u1',
      run: async () => {
        runs += 1
        await gate.promise
        return { secret: 'раз' }
      },
    }
    const first = one.runOnceInTransaction(post(), options)
    await until('первая в транзакции', async () => (runs === 1 ? true : undefined))
    const second = one.runOnceInTransaction(post(), options)
    await blockedOnIndex()
    gate.resolve()
    expect(await Promise.all([first, second])).toEqual([{ secret: 'раз' }, { secret: 'раз' }])
    expect(await refusalOf(one.runOnceInTransaction(post(), options))).toMatchObject({
      data: { code: 'OPERATION_DONE' },
    })
    expect(await rows()).toMatchObject([{ state: 'done', result: null }])
  })

  test('соединение оборвано на COMMIT: запись прошла, велено повторить тем же ключом, второй записи нет', async () => {
    const cut = await openCommitCut(database.url)
    const pool = postgres(cut.url, { max: 1, prepare: false, onnotice: () => {} })
    try {
      const pod = createOperations({ db: overPostgresJs({ client: pool }) })
      const options = { userId: 'u1', run: (tx: Tx) => insertIn(tx, 'платёж'), reply: itemById }
      const first = post()
      cut.arm()
      await expect(pod.runOnceInTransaction(first, options)).rejects.toThrow()
      expect(isOutcome(first)).toBe(false)
      expect(await itemNames()).toEqual(['платёж'])
      expect(await two.runOnceInTransaction(post(), options)).toEqual({ id: 1, name: 'платёж' })
      expect(await itemNames()).toEqual(['платёж'])
    } finally {
      await pool.end({ timeout: 5 })
      await cut.stop()
    }
  })

  test('сорвавшийся `run` ключ не отпускает — тот же ключ выполняет заново; нарочный отказ `reply` отпускает', async () => {
    let failure: Error | undefined = conflictAppError('Недостаточно средств')
    const options = {
      userId: 'u1',
      run: async (tx: Tx) => {
        if (failure) throw failure
        return insertIn(tx, 'платёж')
      },
      reply: itemById,
    }
    const refused = post()
    await expect(one.runOnceInTransaction(refused, options)).rejects.toThrow('Недостаточно средств')
    failure = new Error('соединение умерло')
    const crashed = post()
    await expect(one.runOnceInTransaction(crashed, options)).rejects.toThrow('соединение умерло')
    expect([refused, crashed].map(isOutcome)).toEqual([false, false])
    failure = undefined
    expect(await one.runOnceInTransaction(post(), options)).toEqual({ id: 1, name: 'платёж' })

    const [first, late] = [post({ key: 'key-2' }), post({ key: 'key-2' })]
    const gone = { userId: 'u1', run: (tx: Tx) => insertIn(tx, 'удалят'), reply: goneReply }
    await expect(one.runOnceInTransaction(first, gone)).rejects.toThrow('Запись удалена')
    await expect(two.runOnceInTransaction(late, gone)).rejects.toThrow('Запись удалена')
    expect([first, late].map(isOutcome)).toEqual([true, true])
  })

  test('без ключа — транзакция и `reply`, строк нет', async () => {
    const answer = await one.runOnceInTransaction(post({ key: null }), {
      userId: 'u1',
      run: (tx) => insertIn(tx, 'без ключа'),
      reply: itemById,
    })
    expect(answer).toEqual({ id: 1, name: 'без ключа' })
    expect(await rows()).toEqual([])
  })
})

describe('схема', () => {
  test('повторный прогон ничего не трогает и не ждёт транзакцию, которая держит ключ', async () => {
    const gate = Promise.withResolvers<void>()
    let started = false
    const holding = one.runOnceInTransaction(post(), {
      userId: 'u1',
      run: async () => {
        started = true
        await gate.promise
      },
    })
    await until('первая в транзакции', async () => (started ? true : undefined))
    const lines: string[] = []
    const migrator = postgres(database.url, { max: 1, onnotice: () => {} })
    try {
      await migrator`set statement_timeout = '2s'`
      await operationsSchema().run(migrator, (line) => lines.push(line))
    } finally {
      await migrator.end()
      gate.resolve()
      await holding
    }
    expect(lines).toEqual(['схема актуальна'])
    expect(await rows()).toMatchObject([{ state: 'done' }])
  })

  test('роли подов — чтение и запись строк, и ничего сверх', async () => {
    const [{ name } = { name: '' }] = await database.client<Array<{ name: string }>>`select current_database() as name`
    const role = `${name}_app`
    await database.client.unsafe(`drop owned by "${role}"`).catch(() => undefined)
    await database.client.unsafe(`drop role if exists "${role}"`)
    await database.client.unsafe(`create role "${role}"`)
    const app = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} })
    try {
      await operationsSchema({ appRole: role }).run(database.client, () => undefined)
      await app.unsafe(`set role "${role}"`)
      const db = overPostgresJs({ client: app })
      const pod = createOperations({ db })
      const options = { userId: 'u1', run: async () => 1, reply: (ref: number) => ref }
      expect(await pod.runOnce(post(), options)).toBe(1)
      expect(await pod.runOnceInTransaction(post({ key: 'key-2' }), options)).toBe(1)
      await expect(app`drop table nuxt_stack_operations.operations`).rejects.toThrow('must be owner')
      await expect(app`create table nuxt_stack_operations.other (id int)`).rejects.toThrow('permission denied')
      await expect(app`truncate nuxt_stack_operations.operations`).rejects.toThrow('permission denied')
    } finally {
      await app.end()
      await database.client.unsafe(`drop owned by "${role}"`)
      await database.client.unsafe(`drop role "${role}"`)
    }
  })
})
