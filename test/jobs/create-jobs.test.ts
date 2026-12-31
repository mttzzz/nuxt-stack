import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import type { NitroAppPlugin } from 'nitro/types'
import { fromDrizzle } from 'pg-boss'
import { z } from 'zod'

import { createJobsWithDeadline } from '../../src/jobs/create-jobs.ts'
import {
  createJobs,
  defineQueues,
  defineSchedules,
  FinalJobError,
  type JobInfo,
  SCHEDULE_TICK,
} from '../../src/jobs/index.ts'
import { logger } from '../../src/jobs/logging.ts'
import { connections, disconnected, dropPgBossSchema, openTestDatabase, reinstallPgBossSchema } from './database.ts'
import { captureLogs } from './logs.ts'
import { until } from './until.ts'

/* The whole bus as the application sees it: a real pg-boss on a real Postgres. */

const database = await openTestDatabase(73)
const { client } = database
const logs = captureLogs()

const FAST = {
  expireInSeconds: 60,
  retentionSeconds: 3_600,
  deleteAfterSeconds: 3_600,
  retryLimit: 2,
  retryDelay: 0,
  retryBackoff: false,
  pollingIntervalSeconds: 0.5,
} as const
const QUEUES = defineQueues({
  'mail.send': FAST,
  'mail.rare': { ...FAST, pollingIntervalSeconds: 60 },
  'report.daily': { ...SCHEDULE_TICK, expireInSeconds: 300, pollingIntervalSeconds: 0.5 },
})
const SCHEDULES = defineSchedules({ 'report.daily': { cron: '15 4 * * *', missed: 'once' } }, QUEUES)

/* Each case has its own name: by it, the connections of exactly this bus are visible in `pg_stat_activity`. */
const createTestJobs = (name: string, consumes?: () => boolean) =>
  createJobs({ name, queues: QUEUES, schedules: SCHEDULES, url: () => database.url, consumes })

const FLAGS = ['NUXT_WORKERS', 'NUXT_TEST_MODE', 'NUXT_JOBS_SCHEDULE'] as const
const saved = { ...process.env }
beforeEach(() => {
  for (const flag of FLAGS) delete process.env[flag]
  logs.clear()
})
afterAll(async () => {
  Object.assign(process.env, saved)
  await client.end()
})

interface JobRow {
  state: string
  retry_count: number
  output: unknown
}
async function jobRow(id: string | null): Promise<JobRow | undefined> {
  const [row] = await client<JobRow[]>`select state, retry_count, output from pgboss.job where id = ${id}`
  return row
}
const settled = (id: string | null): Promise<JobRow> =>
  until(`итог задачи ${String(id)}`, async () => {
    const row = await jobRow(id)
    return row?.state === 'completed' || row?.state === 'failed' ? row : undefined
  })

async function schedulesAfterStart(name: string, consumes?: () => boolean): Promise<object[]> {
  const jobs = createTestJobs(name, consumes)
  await jobs.get()
  await jobs.close(1_000)
  return [...(await client<object[]>`select name, key from pgboss.schedule`)]
}

describe('старт', () => {
  /* The pod starts before the migrator and retries startup; a pool per attempt would pile up
     connections until the process ends. */
  it('схемы нет — отказ, и соединения попыток не копятся; схема появилась — та же шина встаёт и заводит очереди', async () => {
    await dropPgBossSchema(database)
    const jobs = createTestJobs('start')

    await Array.fromAsync([1, 2, 3, 4, 5], () => expect(jobs.get()).rejects.toThrow('pg-boss is not installed'))
    expect(await connections(database, 'start')).toBeLessThanOrEqual(3)
    expect(jobs.startupBarrier()).toBe(false)

    await reinstallPgBossSchema(database)
    const [boss, same] = await Promise.all([jobs.get(), jobs.get()])

    expect(same).toBe(boss)
    expect(jobs.startupBarrier()).toBe(true)
    const queues = await client<Array<{ name: string }>>`select name from pgboss.queue order by name`
    expect(queues.map(({ name }) => name)).toEqual(['mail.rare', 'mail.send', 'report.daily', 'start.lost'])
    await jobs.close(1_000)
  })

  it('расписания пишет только процесс, который их ведёт', async () => {
    await reinstallPgBossSchema(database)

    expect(await schedulesAfterStart('no-schedules')).toEqual([])
    process.env.NUXT_JOBS_SCHEDULE = '1'
    expect(await schedulesAfterStart('sender', () => false)).toEqual([])
    expect(await schedulesAfterStart('schedules')).toEqual([{ name: 'report.daily', key: 'schedules' }])
  })

  describe('a schedule dropped from the registry', () => {
    /* The release that still has `report.daily`, with its last tick waiting; then the one without it. */
    async function dropped(queues: object = { 'mail.send': FAST }) {
      await reinstallPgBossSchema(database)
      process.env.NUXT_JOBS_SCHEDULE = '1'
      const former = createTestJobs('dropping')
      const tick = await former.send('report.daily', { v: 1 })
      const work = await former.send('mail.send', { v: 1 })
      await former.close(1_000)
      const next = createJobsWithDeadline(
        { name: 'dropping', queues: defineQueues(queues as typeof QUEUES), url: () => database.url },
        undefined,
        500,
      )
      const boss = await next.get()
      return { boss, next, tick, work }
    }
    const said = () => logs.of('info').find(({ message }) => message === 'тики снятых расписаний удалены')

    it("its last tick goes a while after the start, somebody's work in the same queue stays", async () => {
      const { boss, next, tick, work } = await dropped()
      const own = await boss.send('report.daily', { v: 1, month: 5 }, { singletonKey: 'own' })
      expect(await jobRow(tick)).toMatchObject({ state: 'created' })

      expect(await until('тики удалены', async () => said())).toMatchObject({ queues: ['report.daily'], count: 1 })
      expect(await jobRow(tick)).toBeUndefined()
      expect(await jobRow(own)).toMatchObject({ state: 'created' })
      expect(await jobRow(work)).toMatchObject({ state: 'created' })
      await next.close(1_000)
    })

    it('its queue is in the registry still: whoever takes from it takes the tick too', async () => {
      const { next, tick } = await dropped({ 'mail.send': FAST, 'report.daily': QUEUES['report.daily'] })
      await Bun.sleep(1_200)
      expect(await jobRow(tick)).toMatchObject({ state: 'created' })
      expect(said()).toBeUndefined()
      await next.close(1_000)
    })

    it('a pod that is stopped before that says nothing', async () => {
      const warn = spyOn(logger, 'warn').mockImplementation(() => {})
      const { next } = await dropped()
      await next.close(1_000)
      await Bun.sleep(800)
      expect(said()).toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })
  })

  it('имя, которым не назвать ключ расписания, — отказ сразу', () => {
    expect(() => createJobs({ name: 'my app', queues: QUEUES })).toThrow('имя шины «my app»')
  })
})

/* The copies of failed jobs have been read: the test does not wait for the once-per-15-seconds poll. */
async function readFailures(name: string, jobs: ReturnType<typeof createTestJobs>): Promise<void> {
  await logs.attached([`${name}.lost`])
  await (await jobs.get()).drain(`${name}.lost`)
}

describe('исход задачи', () => {
  const jobs = createTestJobs('worker')
  const attempts: JobInfo[] = []
  const plan: Array<'fail' | 'ok'> = []

  beforeAll(async () => {
    for (const flag of FLAGS) delete process.env[flag]
    await reinstallPgBossSchema(database)
    const mail = z.object({ v: z.literal(1), subject: z.string() })
    await jobs.work('mail.send', mail, async ({ subject }, job) => {
      attempts.push(job)
      if (plan.shift() === 'fail') {
        throw new Error('Failed query: insert into …', { cause: new Error('421 временный отказ') })
      }
      return { subject }
    })
    await logs.attached(['worker.lost'])
  })
  beforeEach(() => {
    attempts.length = 0
    plan.length = 0
  })
  afterAll(() => jobs.close(1_000))

  it('тело и итог доезжают дословно: кириллица, кавычки, переводы строк, эмодзи', async () => {
    const subject = 'Код для входа в «Мой сервис» — ёлка 🎄\n\t\\ "обратная" \'черта\''

    expect(await settled(await jobs.send('mail.send', { v: 1, subject }))).toEqual({
      state: 'completed',
      retry_count: 0,
      output: { subject },
    })
    expect(attempts).toMatchObject([{ attempt: 1, attempts: 3, lastAttempt: false }])
  })

  it('два сбоя и успех: повторы по графику очереди, и ни одной записи error', async () => {
    plan.push('fail', 'fail', 'ok')

    expect(await settled(await jobs.send('mail.send', { v: 1, subject: 'третья' }))).toMatchObject({
      state: 'completed',
      retry_count: 2,
    })
    expect(attempts.map(({ attempt, lastAttempt }) => [attempt, lastAttempt])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ])
    expect(logs.of('error')).toEqual([])
  })

  it('все попытки неудачны: failed с причиной из корня цепочки, запись error одна', async () => {
    plan.push('fail', 'fail', 'fail')

    const id = await jobs.send('mail.send', { v: 1, subject: 'никогда' })

    expect(await settled(id)).toEqual({
      state: 'failed',
      retry_count: 2,
      output: { event: 'failed', error: '421 временный отказ' },
    })
    await (await jobs.get()).drain('worker.lost')
    expect(logs.of('error')).toEqual([
      {
        message: 'mail.send: попытки исчерпаны, задача провалена',
        jobId: id,
        attempts: 3,
        reason: '421 временный отказ',
      },
    ])
  })

  it('тело не по схеме: failed без повторов и без вызова обработчика, поля названы', async () => {
    const id = await jobs.send('mail.send', { v: 2 })

    expect(await settled(id)).toMatchObject({ state: 'failed', retry_count: 0, output: { event: 'invalid' } })
    await (await jobs.get()).drain('worker.lost')
    expect(attempts).toEqual([])
    expect(logs.of('error')).toMatchObject([{ jobId: id, reason: expect.stringMatching(/^v: .+; subject: /u) }])
  })

  it('очереди вне реестра нет ни для отправки, ни для потребителя', async () => {
    // @ts-expect-error — the compiler checks the queue name too
    await expect(jobs.send('mail.sent', {})).rejects.toThrow('mail.sent')
    // @ts-expect-error — same for the consumer
    await expect(jobs.work('mail.sent', z.object({}), async () => {})).rejects.toThrow(
      'очереди mail.sent нет в реестре',
    )
  })
})

it('обработчик сам сообщает о последней неудаче: `lastAttemptLevel: info` — и записи error нет', async () => {
  await reinstallPgBossSchema(database)
  const jobs = createTestJobs('quiet')
  await jobs.work('mail.send', z.object({}), () => Promise.reject(new Error('отказ')), { lastAttemptLevel: 'info' })

  await settled(await jobs.send('mail.send', {}))
  await readFailures('quiet', jobs)
  await jobs.close(1_000)

  expect(logs.of('error')).toEqual([])
  expect(logs.of('info')).toContainEqual(
    expect.objectContaining({ message: 'mail.send: последняя попытка не удалась', reason: 'отказ' }),
  )
})

describe('a repeat will not help', () => {
  const refused = async (name: string, options?: { lastAttemptLevel: 'info' }) => {
    await reinstallPgBossSchema(database)
    const jobs = createTestJobs(name)
    const handler = () => Promise.reject(new FinalJobError('access revoked'))
    await jobs.work('mail.send', z.object({}), handler, options)
    const row = await settled(await jobs.send('mail.send', {}))
    await readFailures(name, jobs)
    await jobs.close(1_000)
    return row
  }

  it('the job fails at the first attempt, with one event that says so', async () => {
    expect(await refused('final')).toEqual({
      state: 'failed',
      retry_count: 0,
      output: { event: 'final', error: 'access revoked' },
    })
    expect(logs.of('error')).toMatchObject([
      { message: 'mail.send: повтор не поможет, задача провалена', attempts: 1, reason: 'access revoked' },
    ])
  })

  it('a handler that reports by itself gets no event beside its own', async () => {
    expect(await refused('final-quiet', { lastAttemptLevel: 'info' })).toMatchObject({ output: { event: 'none' } })
    expect(logs.of('error')).toEqual([])
  })
})

describe('several jobs of a queue', () => {
  const start = async (name: string) => {
    await reinstallPgBossSchema(database)
    return createTestJobs(name)
  }

  it('run side by side, and a job sent here wakes every consumer', async () => {
    const jobs = await start('beside')
    const both = Promise.withResolvers<void>()
    let running = 0
    const handler = (): Promise<void> => {
      running += 1
      if (running === 2) both.resolve()
      return both.promise
    }
    await jobs.work('mail.rare', z.object({}), handler, { concurrency: 2 })
    /* Both have met an empty queue and sleep for a minute. */
    await Bun.sleep(500)

    const ids = [await jobs.send('mail.rare', {}), await jobs.send('mail.rare', {})]
    for (const id of ids) expect(await settled(id)).toMatchObject({ state: 'completed' })
    await jobs.close(1_000)
  })

  it('a job sent inside a transaction is taken right after `wake`, not at the next poll', async () => {
    const jobs = await start('committed')
    jobs.wake('mail.rare')
    await jobs.work('mail.rare', z.object({}), () => Promise.resolve())
    const db = drizzle({ client })
    const send = () => db.transaction((tx) => jobs.send('mail.rare', {}, { db: fromDrizzle(tx, sql) }))
    await Bun.sleep(500)

    const id = await send()
    await Bun.sleep(1_000)
    expect(await jobRow(id)).toMatchObject({ state: 'created' })
    jobs.wake('mail.rare')
    expect(await settled(id)).toMatchObject({ state: 'completed' })

    /* A request that ends after the bus: no error, and no bus started anew. */
    await jobs.close(1_000)
    jobs.wake('mail.rare')
    await Bun.sleep(500)
    expect([await connections(database, 'committed'), logs.of('error')]).toEqual([0, []])
  })

  it('a backlog goes back to back with `burst`, not one job a poll', async () => {
    const jobs = await start('backlog')
    const ids = await Array.fromAsync([1, 2, 3], () => jobs.send('mail.rare', {}))
    const sentAt: Array<Date | undefined> = []
    await jobs.work('mail.rare', z.object({}), async (_data, { createdOn }) => void sentAt.push(createdOn), {
      burst: true,
    })

    for (const id of ids) expect(await settled(id)).toMatchObject({ state: 'completed' })
    const rows = await client<Array<{ at: Date }>>`
      select created_on as at from pgboss.job where name = 'mail.rare' order by created_on`
    expect(sentAt).toEqual(rows.map(({ at }) => at))
    await jobs.close(1_000)
  })

  it('of one group so many at a time, another group does not wait for it', async () => {
    const jobs = await start('groups')
    const other = Promise.withResolvers<void>()
    const running = new Set<string>()
    let mostOfA = 0
    const handler = async ({ group }: { group: string }, { id }: JobInfo): Promise<void> => {
      if (group === 'b') return other.resolve()
      running.add(id)
      mostOfA = Math.max(mostOfA, running.size)
      await other.promise
      await Bun.sleep(700)
      running.delete(id)
    }
    const ids = await Array.fromAsync(['a', 'a', 'b'], (group) =>
      jobs.send('mail.send', { group }, { group: { id: group } }),
    )
    await jobs.work('mail.send', z.object({ group: z.string() }), handler, { concurrency: 3, groupConcurrency: 1 })

    for (const id of ids) expect(await settled(id)).toMatchObject({ state: 'completed' })
    expect(mostOfA).toBe(1)
    await jobs.close(1_000)
  })
})

/* `mail.rare` is polled once a minute: this shows who woke the worker. */
describe('отправка будит воркер очереди в своём процессе', () => {
  const jobs = createTestJobs('wake')

  beforeAll(async () => {
    await reinstallPgBossSchema(database)
    await jobs.work('mail.rare', z.object({}), async () => {})
    /* After this job, the worker is certainly asleep until the next poll. */
    await settled(await jobs.send('mail.rare', {}))
  })
  afterAll(() => jobs.close(1_000))

  it('задача исполнена, не дожидаясь опроса', async () => {
    expect(await settled(await jobs.send('mail.rare', {}))).toMatchObject({ state: 'completed' })
  })

  it('кроме задачи, которую он ещё не увидит: отложенной и в чужой транзакции', async () => {
    const boss = await jobs.get()
    const wake = spyOn(boss, 'notifyWorker')

    await jobs.send('mail.rare', {}, { startAfter: 60 })
    await jobs.send('mail.rare', {}, { db: boss.getDb() })

    expect(wake).not.toHaveBeenCalled()
  })
})

describe('плагин Nitro', () => {
  const closing: Array<() => unknown> = []
  const load = (plugin: NitroAppPlugin): void => {
    const hooks = { hook: (_name: string, listener: () => unknown) => closing.push(listener) }
    Reflect.apply(plugin, undefined, [{ hooks }])
  }
  const handled: unknown[] = []
  const consume = (jobs: ReturnType<typeof createTestJobs>) =>
    jobs.plugin(() => {
      void jobs.workSchedules({
        'report.daily': async (tick) => {
          handled.push(tick)
        },
      })
    })

  beforeEach(() => reinstallPgBossSchema(database))
  afterEach(() => {
    closing.length = 0
    handled.length = 0
  })

  it('процесс с потребителями: шина поднимается в фоне, тики расписаний разбираются, закрытие приложения её гасит', async () => {
    const jobs = createTestJobs('plugin')

    load(consume(jobs))
    expect(jobs.startupBarrier()).toBe(false)
    await until('старт шины', async () => jobs.startupBarrier() || undefined)

    await settled(await jobs.send('report.daily', { v: 1 }))
    expect(handled).toEqual([{ v: 1 }])

    for (const close of closing) close()
    await disconnected(database, 'plugin')
    await expect(jobs.send('report.daily', { v: 1 })).rejects.toThrow('шина задач закрыта')
  })

  it('схемы ещё нет: о сорванном старте одна запись на процесс, а не по одной на очередь', async () => {
    await dropPgBossSchema(database)
    const jobs = createTestJobs('early')

    load(consume(jobs))
    await until('отчёт о старте', async () => logs.of('error').length > 0 || undefined)
    await Bun.sleep(300)

    expect(logs.of('error')).toEqual([
      { message: 'шина задач не стартовала, повтор', attempt: 1, retryInMs: 5_000, error: 'pg-boss is not installed' },
    ])
    await jobs.close(1_000)
  })

  it.each<[string, Record<string, string>, boolean]>([
    ['сервер тестов', { NUXT_TEST_MODE: '1' }, true],
    ['процесс, который задачи только отправляет', {}, false],
    ['он же с включёнными потребителями', { NUXT_WORKERS: '1' }, false],
  ])(
    '%s: шина не стартует и готовность не держит, а отправка её поднимает — задача ждёт в очереди',
    async (_name, env, consumes) => {
      Object.assign(process.env, env)
      const jobs = createTestJobs('lazy', () => consumes)

      load(consume(jobs))

      expect(jobs.startupBarrier()).toBe('off')
      await Bun.sleep(300)
      expect(await connections(database, 'lazy')).toBe(0)

      const id = await jobs.send('report.daily', { v: 1 })
      await Bun.sleep(1_000)
      expect(await jobRow(id)).toMatchObject({ state: 'created' })
      expect(handled).toEqual([])
      await jobs.close(1_000)
    },
  )
})
