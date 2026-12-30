import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'

import { eq, sql } from 'drizzle-orm'
import { QueryBuilder } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { askChecks, type Checks, type ChecksOptions, runChecks } from '../../src/checks/index.ts'
import { checksSchema } from '../../src/checks/migrate.ts'
import { buildServerSentryOptions } from '../../src/sentry/runtime/utils/server-options.ts'
import type { SentryEvent } from '../sentry/helpers/fake-sentry.ts'
import { startSdk } from '../sentry/helpers/sdk.ts'
import { openChecksDatabase, orders } from './database.ts'

/* Real Postgres and SDK: events are in the form in which they would go over the wire. */

setDefaultTimeout(60_000)

const database = await openChecksDatabase(110)
const { client, put } = database
const journal: unknown[][] = []
for (const method of ['info', 'warn', 'error'] as const) {
  spyOn(console, method).mockImplementation((...values) => {
    journal.push(values)
  })
}
/* The options are the production ones, without process hooking: the depth at which the SDK truncates
   fields, and text scrubbing. */
const sdk = startSdk({ ...buildServerSentryOptions({ extraIntegrations: [] }), integrations: [] })
let app = database.open()

beforeEach(async () => {
  await database.reset()
  await sdk.take()
  journal.length = 0
})
afterAll(async () => {
  await Promise.all([sdk.stop(), app.end(), client.end()])
})

const EMPTY_ORDER = {
  says: 'заказ без позиций',
  find: sql`select id, email from checks_orders where lines = 0`,
}
const CHECKS: Checks = { 'orders.empty': EMPTY_ORDER }

/** One night: a run and what it sent to Sentry. */
async function night(
  checks: Checks = CHECKS,
  options: Partial<ChecksOptions> = {},
): Promise<{ titles: unknown[]; events: SentryEvent[]; report: Awaited<ReturnType<typeof runChecks>> }> {
  const report = await runChecks({ db: app.db, checks, ...options })
  const events = await sdk.take()
  return { report, events, titles: events.map(({ message }) => message) }
}

describe.each(['postgres.js', 'Bun.SQL'] as const)('драйвер %s', (driver) => {
  beforeEach(async () => {
    await app.end()
    app = database.open(driver)
  })
  afterEach(async () => {
    await app.end()
    app = database.open()
  })

  test('в первый раз говорит обо всём, о старых строках молчит, о четвёртой говорит и называет её', async () => {
    await put(0, 1, 2, 3)
    await put(5, 10)
    expect((await night()).titles).toEqual(['[checks] заказ без позиций: новых 3, всего 3'])

    const { titles, report } = await night()
    expect(titles).toEqual([])
    expect(report).toEqual({ asked: 1, found: { 'orders.empty': 3 }, unanswered: {} })

    await put(0, 4)
    const { events } = await night()
    expect(events).toMatchObject([
      {
        message: '[checks] заказ без позиций: новых 1, всего 4',
        level: 'error',
        tags: { source: 'checks' },
        extra: { args: [{ check: 'orders.empty', ids: ['4'] }] },
      },
    ])
  })

  test('строка ушла — молчит, вернулась — говорит снова', async () => {
    await put(0, 1, 4)
    await night()
    await put(5, 4)
    expect((await night()).titles).toEqual([])
    await put(0, 4)
    expect((await night()).titles).toEqual(['[checks] заказ без позиций: новых 1, всего 2'])
  })

  test('медленный вопрос обрывает срок, сломанный — база; о каждом сказано, а остальные отвечены', async () => {
    await put(0, 1)
    const { titles, report } = await night(
      {
        slow: { says: 'ждём', find: sql`select 1 as id from pg_sleep(50)` },
        broken: { says: 'опечатка', find: sql`select id from no_such_table` },
        ...CHECKS,
      },
      { deadlineMs: 3_000 },
    )

    expect(titles).toEqual([
      '[checks] slow: ответа нет: canceling statement due to statement timeout',
      '[checks] broken: ответа нет: relation "no_such_table" does not exist',
      '[checks] заказ без позиций: новых 1, всего 1',
    ])
    expect(report).toEqual({
      asked: 3,
      found: { 'orders.empty': 1 },
      unanswered: {
        slow: 'canceling statement due to statement timeout',
        broken: 'relation "no_such_table" does not exist',
      },
    })
  })

  test.each([
    ['функцией', sql`select id from checks_orders where checks_touch(id)`, 'cannot execute UPDATE in a read-only'],
    ['в `with`', sql`with gone as (delete from checks_orders returning id) select id from gone`, 'data-modifying'],
  ])('запись внутри вопроса отвергает база: %s', async (_name, find, reason) => {
    await put(0, 1)
    const { titles } = await night({ writes: { says: 'пишет', find }, ...CHECKS })

    expect(titles).toEqual([
      expect.stringContaining(`[checks] writes: ответа нет: `),
      '[checks] заказ без позиций: новых 1, всего 1',
    ])
    expect(titles[0]).toContain(reason)
  })

  test('отказ базы цитирует значение строки — ни в событии, ни в журнале его нет', async () => {
    await put(0, 1)
    const find = sql`select id from checks_orders where email::int > 0`
    const { events, report } = await night({ people: { says: 'люди', find } })

    expect(report.unanswered.people).toBe('invalid input syntax for type integer: "[Filtered]"')
    expect(JSON.stringify([events, journal])).not.toContain('example.com')
  })
})

describe('вопрос без ответа', () => {
  const BROKEN: Checks = { 'orders.empty': { ...EMPTY_ORDER, find: sql`select id from no_such_table` } }

  test('сказано один раз, пока он сломан; прежние строки не забыты, и починка не выдаёт их за новые', async () => {
    await put(0, 1, 2)
    await night()

    expect((await night(BROKEN)).titles).toHaveLength(1)
    expect((await night(BROKEN)).titles).toEqual([])
    expect((await night()).titles).toEqual([])
    await put(0, 3)
    expect((await night()).titles).toEqual(['[checks] заказ без позиций: новых 1, всего 3'])
    expect((await night(BROKEN)).titles).toHaveLength(1)
  })

  test('сломался иначе — это новость', async () => {
    await night(BROKEN)
    const { titles } = await night({ 'orders.empty': { ...EMPTY_ORDER, find: sql`select name from checks_orders` } })
    expect(titles).toEqual(['[checks] orders.empty: ответа нет: column "name" does not exist'])
  })

  test('нарушений больше десяти тысяч — отказ, а не список на всю память пода', async () => {
    const find = sql`select generate_series(1, 10001) as id`
    expect((await night({ all: { says: 'всё сразу', find } })).report.unanswered).toEqual({ all: 'строк больше 10000' })
  })
})

describe('issue в Sentry', () => {
  const fingerprints = async (checks?: Checks) => (await night(checks)).events.map(({ fingerprint }) => fingerprint)

  test('у новой строки свой, у вернувшейся — прежний: иначе четвёртая потерялась бы в открытом issue трёх старых', async () => {
    await put(0, 1, 2, 3)
    expect(await fingerprints()).toEqual([['checks', 'orders.empty', '1', '2', '3']])
    await put(0, 4)
    expect(await fingerprints()).toEqual([['checks', 'orders.empty', '4']])
    await put(5, 4)
    await night()
    await put(0, 4)
    expect(await fingerprints()).toEqual([['checks', 'orders.empty', '4']])
  })

  test('новых сотня — событие называет двадцать, а запомнены все', async () => {
    await put(0, ...Array.from({ length: 100 }, (_, index) => index + 1))
    const { events } = await night()

    expect(events).toMatchObject([{ message: '[checks] заказ без позиций: новых 100, всего 100' }])
    expect(events[0]?.fingerprint).toHaveLength(22)
    expect((await night()).titles).toEqual([])
  })
})

describe('исключения', () => {
  const EXCEPT: Checks = {
    'orders.empty': { ...EMPTY_ORDER, except: { '7': 'пробный заказ, на него ссылаются тесты' } },
  }

  test('о названной строке молчит; починили её — просит убрать исключение, один раз', async () => {
    await put(0, 1, 7)
    const { titles, report } = await night(EXCEPT)
    expect(titles).toEqual(['[checks] заказ без позиций: новых 1, всего 1'])
    expect(report.found).toEqual({ 'orders.empty': 1 })

    await put(5, 7)
    const { events } = await night(EXCEPT)
    expect(events).toMatchObject([
      {
        message: '[checks] orders.empty: исключения больше не нужны, уберите их',
        level: 'warning',
        extra: { args: [{ ids: ['7'] }] },
      },
    ])
    expect((await night(EXCEPT)).titles).toEqual([])
  })

  test('исключение убрали, а строка на месте — она новая', async () => {
    await put(0, 7)
    expect((await night(EXCEPT)).titles).toEqual([])
    expect((await night()).titles).toEqual(['[checks] заказ без позиций: новых 1, всего 1'])
  })
})

describe('личных данных нет ни в событии, ни в журнале', () => {
  test.each([
    ['лишняя колонка', sql`select id, email from checks_orders`, undefined],
    ['почта вместо ключа', sql`select email as id from checks_orders`, 'в колонке `id` не ключ строки'],
    ['ключа нет вовсе', sql`select null as id from checks_orders`, 'в колонке `id` не ключ строки'],
  ])('%s', async (_name, find, failure) => {
    await put(0, 1)
    const { events, report } = await night({ people: { says: 'люди', find } })

    expect(events).toHaveLength(1)
    expect(report.unanswered.people).toBe(failure)
    expect(JSON.stringify([events, journal])).not.toContain('example.com')
  })
})

describe('форма запроса', () => {
  const qb = new QueryBuilder()
  test.each([
    ['построитель drizzle', qb.select({ id: orders.id }).from(orders).where(eq(orders.lines, 0))],
    ['параметр', sql`select id from ${orders} where ${orders.lines} = ${0}`],
    ['комментарий в конце', sql`select id from checks_orders where lines = 0 -- без позиций`],
    ['`with`', sql`with bad as (select id from checks_orders where lines = 0) select id from bad order by id desc`],
    ['строка названа дважды', sql`select o.id from checks_orders o, generate_series(1, 2) where lines = 0`],
  ])('%s', async (_name, find) => {
    await put(0, 1, 2)
    await put(5, 3)
    const [answer] = await askChecks({ db: app.db, checks: { any: { says: 'любой', find } } })
    expect(answer).toEqual({ name: 'any', says: 'любой', ids: ['1', '2'], unneeded: [] })
  })

  test('ключ файла в хранилище: путь на всю колонку в 191 знак', async () => {
    const key = `orders/42/${'f'.repeat(177)}.jpg`
    const find = sql`select ${key}::varchar(191) as id`
    const [answer] = await askChecks({ db: app.db, checks: { any: { says: 'любой', find } } })
    expect(answer).toMatchObject({ ids: [key] })
  })
})

test('два сервера разом — событие одно', async () => {
  await put(0, 1)
  const checks: Checks = { gate: { says: 'ворота', find: sql`select id from checks_gate` }, ...CHECKS }
  const neighbour = database.open()
  const openGate = await database.closeGate()
  try {
    const first = night(checks, { deadlineMs: 50_000 })
    await database.blocked(1)
    const second = runChecks({ db: neighbour.db, checks, deadlineMs: 50_000 })
    /* The second one is waiting: on the answers table behind the first, and without that table's lock it would be
       next to the first, at the gate. */
    await database.blocked(2)
    await openGate()

    await second
    const { titles } = await first
    expect([...titles, ...(await sdk.take())]).toEqual(['[checks] заказ без позиций: новых 1, всего 1'])
  } finally {
    await openGate()
    await neighbour.end()
  }
})

test('соединение оборвано посреди прогона — падает он сам, а не каждый вопрос; следующий скажет о строке', async () => {
  await put(0, 1)
  const openGate = await database.closeGate()
  const cut = night({ gate: { says: 'ворота', find: sql`select id from checks_gate` }, ...CHECKS })
  const failure = cut.then(
    () => undefined,
    (error: unknown) => error,
  )
  await database.blocked(1)
  await client`select pg_terminate_backend(pid) from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`
  expect(await failure).toBeInstanceOf(Error)
  await openGate()

  expect(await sdk.take()).toEqual([])
  expect((await night()).titles).toEqual(['[checks] заказ без позиций: новых 1, всего 1'])
})

test('`askChecks` только отвечает: ни таблицы прошлых ответов, ни событий ему не нужно', async () => {
  await put(0, 1, 2)
  await client`drop schema nuxt_stack_checks cascade`
  const checks: Checks = {
    ...CHECKS,
    excepted: { ...EMPTY_ORDER, except: { '1': 'известно', '9': 'строки давно нет' } },
    broken: { says: 'опечатка', find: sql`select id from no_such_table` },
  }

  expect(await askChecks({ db: app.db, checks })).toEqual([
    { name: 'orders.empty', says: 'заказ без позиций', ids: ['1', '2'], unneeded: [] },
    { name: 'excepted', says: 'заказ без позиций', ids: ['2'], unneeded: ['9'] },
    {
      name: 'broken',
      says: 'опечатка',
      ids: [],
      unneeded: [],
      failure: 'relation "no_such_table" does not exist',
    },
  ])
  expect(await sdk.take()).toEqual([])
})

test('шаг мигратора: повторный ничего не меняет, а роли подов хватает строк, и ничего сверх', async () => {
  await put(0, 1)
  const [{ name } = { name: '' }] = await client<Array<{ name: string }>>`select current_database() as name`
  const role = `${name}_app`
  await client.unsafe(`drop owned by "${role}"`).catch(() => undefined)
  await client.unsafe(`drop role if exists "${role}"`)
  await client.unsafe(`create role "${role}"`)
  const pod = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} })
  const lines: string[] = []
  try {
    await checksSchema({ appRole: role }).run(client, (line) => lines.push(line))
    expect(lines).toEqual(['схема актуальна'])
    await client.unsafe(`grant select on checks_orders to "${role}"`)
    await pod.unsafe(`set role "${role}"`)
    expect((await night(CHECKS, { db: drizzle({ client: pod }) })).titles).toHaveLength(1)
    await expect(pod`truncate nuxt_stack_checks.answers`).rejects.toThrow('permission denied')
  } finally {
    await pod.end()
    await client.unsafe(`drop owned by "${role}"`)
    await client.unsafe(`drop role "${role}"`)
  }
})
