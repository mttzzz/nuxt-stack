import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  type Mock,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from 'bun:test'

import { sql } from 'drizzle-orm'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { ofetch } from 'ofetch'
import postgres from 'postgres'
import { z } from 'zod'

import { createFlows, done, type FlowList, type Flows, type Outcome, refused, skipped } from '../../src/flows/index.ts'
import { flowsSchema } from '../../src/flows/migrate.ts'
import { withDeadline } from '../../src/server/deadline.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'

/* A real Postgres: concurrent writes, locks, permissions and driver errors are its own, not ours. */

setDefaultTimeout(30_000)

const flowList = {
  'bank.statement': { title: 'Выписка банка', kind: 'schedule', everySeconds: 300 },
  'shop.orders': { title: 'Заказы из магазина', kind: 'people' },
  'geo.country': { title: 'Страна по адресу', kind: 'rare' },
} as const satisfies FlowList

let database: TestDatabase
/* A pod with one connection: a row read queues behind a write, even one that was not waited for. */
let pod: postgres.Sql
let db: PostgresJsDatabase
let flows: Flows<typeof flowList>
/* The pods' role. Its schema privileges go away with the schema, so every test starts without them. */
let role: string
/* In production `warn` is also a Sentry event, `info` is not. */
let journal: Record<'warn' | 'info', Mock<(...line: unknown[]) => void>>

const connect = (max: number): postgres.Sql => postgres(database.url, { max, prepare: false, onnotice: () => {} })

/** A run of the migrator step: returns its log lines. */
async function deploy(list: FlowList = flowList, appRole?: string): Promise<string[]> {
  const lines: string[] = []
  const step = flowsSchema({ flows: list, ...(appRole !== undefined && { appRole }) })
  await step.run(database.client, (line) => lines.push(line))
  return lines
}

async function dropRole(): Promise<void> {
  const [existing] = await database.client`select 1 from pg_roles where rolname = ${role}`
  if (existing === undefined) return
  await database.client.unsafe(`drop owned by "${role}"`)
  await database.client.unsafe(`drop role "${role}"`)
}

beforeAll(async () => {
  database = await openTestDatabase(93)
  pod = connect(1)
  db = drizzle({ client: pod })
  flows = createFlows({ db, flows: flowList })
  const [current] = await database.client<Array<{ name: string }>>`select current_database() as name`
  role = `${current!.name}_app`
  /* The previous run may have been cut short. */
  await dropRole()
  await database.client.unsafe(`create role "${role}"`)
})
beforeEach(async () => {
  await database.client`drop schema if exists nuxt_stack_flows cascade`
  await deploy()
  journal = {
    warn: spyOn(console, 'warn').mockImplementation(() => {}),
    info: spyOn(console, 'info').mockImplementation(() => {}),
  }
})
afterEach(() => {
  journal.warn.mockRestore()
  journal.info.mockRestore()
})
afterAll(async () => {
  await dropRole()
  await Promise.all([database.client.end(), pod.end()])
})

const ZERO = { done: 0, empty: 0, refused: 0, skipped: 0, items: 0, succeeded: false, failed: false, reason: null }

/** What is recorded about the flow. `succeeded` and `failed`: the timestamp exists and is by the database clock. */
async function pulse(name: keyof typeof flowList = 'bank.statement') {
  const [row] = await pod`
    select done::int, empty::int, refused::int, skipped::int, items::int,
      coalesce(abs(extract(epoch from last_success_at - now())) < 600, false) as succeeded,
      coalesce(abs(extract(epoch from last_failure_at - now())) < 600, false) as failed,
      last_reason as reason
    from nuxt_stack_flows.flows where name = ${name}`
  return row
}

/** A field that is no longer in the service's response. */
const renamed: { total: number } = JSON.parse('{}')

describe.each<[string, (outcome: Outcome) => Promise<unknown>]>([
  ['run', (outcome) => flows.run('bank.statement', async () => outcome)],
  ['record', (outcome) => flows.record('bank.statement', outcome)],
])('исход через `%s`', (_name, send) => {
  test.each<[string, Outcome, Partial<Record<keyof typeof ZERO, unknown>>]>([
    ['прошёл, и что-то есть', done(3), { done: 1, items: 3, succeeded: true }],
    ['прошёл, и пусто', done(0), { empty: 1, succeeded: true }],
    ['отказ', refused('банк ответил 403'), { refused: 1, failed: true, reason: 'банк ответил 403' }],
    ['не ходил', skipped('нет токена'), { skipped: 1, failed: true, reason: 'нет токена' }],
    ['вместо числа — ничего: не «пусто»', done(renamed.total), { refused: 1, failed: true, reason: 'done(undefined)' }],
  ])('%s', async (_case, outcome, changed) => {
    await send(outcome)

    expect(await pulse()).toEqual({ ...ZERO, ...changed })
    expect(await pulse('shop.orders')).toEqual(ZERO)
  })
})

describe('исход', () => {
  test('счётчики копятся, а причина прошлого отказа видна и после успеха', async () => {
    await flows.record('shop.orders', done(2))
    await flows.record('shop.orders', refused('магазин ответил 500'))
    await flows.record('shop.orders', done(5))
    await flows.record('shop.orders', done(0))

    expect(await pulse('shop.orders')).toEqual({
      done: 2,
      empty: 1,
      refused: 1,
      skipped: 0,
      items: 7,
      succeeded: true,
      failed: true,
      reason: 'магазин ответил 500',
    })
  })

  test('`run` отдаёт значение `done`, а без него и без обмена — undefined', async () => {
    const rows = [{ id: 1 }]

    expect(await flows.run('bank.statement', async () => done(rows.length, rows))).toBe(rows)
    expect(await flows.run('bank.statement', async () => done(0))).toBeUndefined()
    expect(await flows.run('bank.statement', async () => refused('нет'))).toBeUndefined()
    expect(await flows.run('bank.statement', async () => skipped('нет'))).toBeUndefined()
  })

  test('время — по часам базы: у пода они врут', async () => {
    setSystemTime(new Date('2001-01-01T00:00:00Z'))
    try {
      await flows.record('bank.statement', done(1))
      await flows.record('bank.statement', refused('нет'))
    } finally {
      setSystemTime()
    }

    expect(await pulse()).toMatchObject({ succeeded: true, failed: true })
  })

  test('строки потока ещё или уже нет — ни отказа, ни записи в журнале, ни новой строки', async () => {
    await deploy({ 'shop.orders': flowList['shop.orders'] })

    expect(await flows.run('bank.statement', async () => done(1, 'выписка'))).toBe('выписка')

    expect(await pulse()).toBeUndefined()
    expect([...journal.warn.mock.calls, ...journal.info.mock.calls]).toEqual([])
  })
})

/* A third-party service: silent on `/silent`, answers everything else with a refusal that has a body. */
const service = Bun.serve({
  port: 0,
  fetch: ({ url }) =>
    url.endsWith('/silent')
      ? new Promise<Response>(() => {})
      : Response.json({ client: 'anna@example.com' }, { status: 401, statusText: 'Unauthorized' }),
})
afterAll(() => service.stop(true))
const SILENT = `${service.url.origin}/silent`

describe('исключение', () => {
  test('отказ, а вызвавший получает его же', async () => {
    const failure = Object.freeze(new Error('банк не ответил'))

    await expect(flows.run('bank.statement', () => Promise.reject(failure))).rejects.toBe(failure)

    expect(await pulse()).toEqual({ ...ZERO, refused: 1, failed: true, reason: 'банк не ответил' })
  })

  test.each<[string, (signal: AbortSignal) => Promise<unknown>]>([
    ['fetch', (signal) => fetch(SILENT, { signal })],
    /* `$fetch` wraps it in its own error. */
    ['$fetch', (signal) => ofetch(SILENT, { signal })],
  ])('AbortError от %s — попытку остановила выкатка: не записано ничего', async (_name, ask) => {
    const stop = new AbortController()
    const attempt = flows.run('bank.statement', async () => {
      await ask(stop.signal)
      return done(1)
    })
    stop.abort()

    await expect(attempt).rejects.toThrow('abort')
    expect(await pulse()).toEqual(ZERO)
  })

  test.each<[string, () => Promise<unknown>]>([
    ['fetch', () => fetch(SILENT, { signal: AbortSignal.timeout(20) })],
    ['$fetch', () => ofetch(SILENT, { timeout: 20, retry: 0 })],
  ])('TimeoutError от %s — служба не ответила в срок: отказ', async (_name, ask) => {
    const attempt = flows.run('bank.statement', async () => {
      await ask()
      return done(1)
    })

    await expect(attempt).rejects.toThrow()
    expect(await pulse()).toMatchObject({ refused: 1, reason: expect.stringMatching(/time/u) })
  })
})

const orders = z.object({ orders: z.array(z.string()) })

describe('причина — одна короткая строка', () => {
  test.each<[string, () => unknown, string]>([
    [
      'от запроса к своей базе — ответ базы, без SQL и данных',
      () => db.execute(sql`insert into lost_orders (email) values (${'anna@example.com'})`),
      'relation "lost_orders" does not exist',
    ],
    [
      'от адреса — только хост: ключ бывает и в пути',
      () => ofetch(`${service.url.origin}/hooks/s3cr3t/orders?key=s3cr3t`, { retry: 0 }),
      `[GET] "${service.url.origin}": 401 Unauthorized`,
    ],
    [
      'пароль и токен вырезаны',
      () => Promise.reject(new Error('вход postgres://app:s3cr3t@db.example.com/app, access_token=s3cr3t')),
      'вход postgres://app:[Filtered]@db.example.com access_token=[Filtered]',
    ],
    [
      'тело ответа не хранится: JSON',
      () => Promise.reject(new Error('банк ответил 400: {"client":"anna@example.com"}')),
      'банк ответил 400',
    ],
    [
      'тело ответа не хранится: XML в одну строку',
      () => Promise.reject(new Error('банк ответил 400: <?xml version="1.0"?><client>anna@example.com</client>')),
      'банк ответил 400',
    ],
    [
      'тело ответа не хранится: текст с новой строки',
      () => Promise.reject(new Error('\n502 Bad Gateway\r\nanna@example.com')),
      '502 Bad Gateway',
    ],
    ['разбор не прошёл — имя ошибки, а не её список', async () => orders.parse({ orders: [1] }), 'ZodError'],
    [
      'нулевой байт не роняет запись',
      () => Promise.reject(new Error('банк\u0000ответил\t отказом')),
      'банк ответил отказом',
    ],
    ['длинная обрезана, и знак не порван', () => Promise.reject(new Error(`${'я'.repeat(199)}🙂`)), 'я'.repeat(199)],
    ['брошена строка', () => Promise.reject('банк закрыт'), 'банк закрыт'],
    ['брошен объект', () => Promise.reject({ client: 'anna@example.com' }), 'без причины'],
  ])('%s', async (_name, fail, reason) => {
    const work = async () => {
      await fail()
      return done(1)
    }

    await expect(flows.run('bank.statement', work)).rejects.toBeDefined()

    expect(await pulse()).toEqual({ ...ZERO, refused: 1, failed: true, reason })
  })

  test('огромный текст не держит цикл событий', async () => {
    const text = 'я'.repeat(20_000_000)
    const startedAt = performance.now()
    await flows.record('bank.statement', refused(text))

    expect(performance.now() - startedAt).toBeLessThan(1_000)
    expect(await pulse()).toMatchObject({ refused: 1, reason: 'я'.repeat(200) })
  })

  test('текст самого проекта проходит то же самое', async () => {
    await flows.record('bank.statement', refused('403 https://api.example.com/s3cr3t\n{"client":"anna@example.com"}'))
    expect(await pulse()).toMatchObject({ refused: 1, reason: '403 https://api.example.com' })

    await flows.record('bank.statement', skipped(''))
    expect(await pulse()).toMatchObject({ skipped: 1, reason: 'без причины' })
  })
})

/** A transaction under the pods' role: the connection goes back to the pooler without that role. */
const asPod = (work: (own: Flows<typeof flowList>) => Promise<unknown>) =>
  db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role "${role}"`))
    await work(createFlows({ db: tx, flows: flowList }))
  })

describe('запись не удалась — работа цела', () => {
  const failure = new Error('банк не ответил по договору 4711')

  /** Three exchanges in a row: each must end as if there were no pulse. */
  async function exchange(own: typeof flows): Promise<void> {
    expect(await own.run('bank.statement', async () => done(1, 'выписка'))).toBe('выписка')
    await expect(own.run('bank.statement', () => Promise.reject(failure))).rejects.toBe(failure)
    await own.record('shop.orders', refused(failure.message))
  }

  test('таблицы нет: одна запись на всех, и шаг мигратора в ней назван', async () => {
    await database.client`drop schema nuxt_stack_flows cascade`

    await exchange(createFlows({ db, flows: flowList }))

    expect(journal.warn.mock.calls).toEqual([
      [
        '[flows]',
        'пульс не пишется: нужен шаг мигратора flowsSchema',
        { error: 'relation "nuxt_stack_flows.flows" does not exist' },
      ],
    ])
    expect(journal.info).not.toHaveBeenCalled()
  })

  test('роли подов не дали прав: то же самое', async () => {
    const attempt = asPod(async (own) => {
      expect(await own.run('bank.statement', async () => done(1, 'выписка'))).toBe('выписка')
    })
    /* The refusal also aborts the transaction itself, and without one the role cannot be tried on. */
    await expect(attempt).rejects.toThrow('permission denied')

    expect(journal.warn.mock.calls).toEqual([
      [
        '[flows]',
        'пульс не пишется: нужен шаг мигратора flowsSchema',
        { error: 'permission denied for schema nuxt_stack_flows' },
      ],
    ])
  })

  test('базы нет: строка журнала, а не событие, и причины отказа в ней нет', async () => {
    const nowhere = postgres('postgres://user:password@127.0.0.1:1/db', { max: 1, onnotice: () => {} })
    try {
      await exchange(createFlows({ db: drizzle({ client: nowhere }), flows: flowList }))
    } finally {
      await nowhere.end({ timeout: 0 })
    }

    expect(journal.info.mock.calls).toEqual([
      ['[flows]', 'пульс не записан', { error: expect.stringContaining('ECONNREFUSED') }],
    ])
    expect(journal.warn).not.toHaveBeenCalled()
  })

  test('база молчит: вызвавший ждёт не дольше секунды, а исход дойдёт, когда та очнётся', async () => {
    const locked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const holder = database.client.begin(async (tx) => {
      await tx`select 1 from nuxt_stack_flows.flows where name = 'bank.statement' for update`
      locked.resolve()
      await release.promise
    })
    await locked.promise

    const answer = await withDeadline(
      flows.run('bank.statement', async () => done(1, 'выписка')),
      5_000,
    )
    release.resolve()
    await holder

    expect(answer).toBe('выписка')
    expect(await pulse()).toMatchObject({ done: 1, items: 1 })
  })
})

/** Rows as they are: any rewrite changes `ctid`, even one with the same values. */
const stored = async () => [
  ...(await database.client`select ctid, flows.* from nuxt_stack_flows.flows as flows order by name`),
]

test('пишут два пода, а мигратор всё это время правит ту же строку: ни один исход не потерян', async () => {
  const pools = [connect(4), connect(4)]
  const pods = pools.map((client) => createFlows({ db: drizzle({ client }), flows: flowList }))
  const progress = { written: 0 }
  const records = Array.from({ length: 200 }, async (_, index) => {
    await pods[index % 2]!.record('bank.statement', done(2))
    progress.written += 1
  })
  let title = ''
  for (let number = 1; progress.written < records.length; number += 1) {
    title = `Выписка, правка ${number}`
    await deploy({ ...flowList, 'bank.statement': { ...flowList['bank.statement'], title } })
  }
  /* The pool closes once it has also finished what `record` did not wait for. */
  await Promise.all(pools.map((client) => client.end()))

  expect(await pulse()).toMatchObject({ done: 200, items: 400 })
  expect(await stored()).toContainEqual(expect.objectContaining({ name: 'bank.statement', title }))
})

describe('шаг мигратора', () => {
  test('ставит таблицу и строки; повтор с тем же списком не меняет ничего и записи пода не ждёт', async () => {
    await database.client`drop schema nuxt_stack_flows cascade`
    expect(await deploy(flowList, role)).toEqual(['схема установлена'])
    expect(await stored()).toMatchObject([
      { name: 'bank.statement', title: 'Выписка банка', kind: 'schedule', every_seconds: 300, done: '0' },
      { name: 'geo.country', title: 'Страна по адресу', kind: 'rare', every_seconds: null, last_success_at: null },
      { name: 'shop.orders', title: 'Заказы из магазина', kind: 'people', every_seconds: null, last_reason: null },
    ])
    await flows.record('bank.statement', done(3))
    const before = await stored()

    const rollback = new Error('откат')
    let repeated: unknown
    const writing = pod.begin(async (tx) => {
      await tx`update nuxt_stack_flows.flows set done = done + 1`
      repeated = await withDeadline(deploy(flowList, role), 5_000)
      throw rollback
    })

    await expect(writing).rejects.toBe(rollback)
    expect(repeated).toEqual(['схема актуальна'])
    expect(await stored()).toEqual(before)
  })

  test('список сменился: у прежних — новое название, вид и ритм, снятый удалён, счётчики целы', async () => {
    await flows.record('bank.statement', done(3))
    await flows.record('shop.orders', refused('магазин закрыт'))
    const [bank, , shop] = await stored()

    const lines = await deploy({
      'bank.statement': { title: 'Выписка за день', kind: 'schedule', everySeconds: 86_400 },
      'mail.delivery': { title: 'Доставка писем', kind: 'schedule', everySeconds: 600 },
      'shop.orders': { title: 'Заказы из магазина', kind: 'schedule', everySeconds: 60 },
    })

    expect(lines).toEqual(['схема актуальна', 'удалены вместе со счётчиками: geo.country'])
    expect(await stored()).toEqual([
      { ...bank, ctid: expect.anything(), title: 'Выписка за день', every_seconds: 86_400 },
      expect.objectContaining({ name: 'mail.delivery', every_seconds: 600, done: '0', last_success_at: null }),
      { ...shop, ctid: expect.anything(), kind: 'schedule', every_seconds: 60 },
    ])

    await deploy()
    expect(await stored()).toMatchObject([
      { name: 'bank.statement', done: '1', items: '3' },
      { name: 'geo.country' },
      { name: 'shop.orders', kind: 'people', every_seconds: null, refused: '1' },
    ])
  })

  test('роли подов хватает записать любой исход, и ничего сверх', async () => {
    await deploy(flowList, role)

    await asPod(async (own) => {
      for (const outcome of [done(3), done(0), refused('банк закрыт'), skipped('нет токена')]) {
        await own.record('bank.statement', outcome)
      }
    })
    expect(await pulse()).toMatchObject({ done: 1, items: 3, empty: 1, refused: 1, skipped: 1, reason: 'нет токена' })

    for (const statement of [
      `insert into nuxt_stack_flows.flows (name, title, kind) values ('own.flow', 'Свой', 'rare')`,
      `delete from nuxt_stack_flows.flows`,
      `truncate nuxt_stack_flows.flows`,
      `update nuxt_stack_flows.flows set title = 'Другое'`,
      `alter table nuxt_stack_flows.flows add column own text`,
      `create table nuxt_stack_flows.own (id int)`,
    ]) {
      const attempt = pod.begin(async (tx) => {
        await tx.unsafe(`set local role "${role}"`)
        await tx.unsafe(statement)
      })
      await expect(attempt).rejects.toThrow(/^(?:permission denied for|must be owner of) /u)
    }
  })
})
