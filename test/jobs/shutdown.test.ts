import { afterAll, beforeEach, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test'
import { join } from 'node:path'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { fromDrizzle } from 'pg-boss'
import { z } from 'zod'

import { createJobs, defineQueues, defineSchedules, SCHEDULE_TICK } from '../../src/jobs/index.ts'
import {
  connections,
  disconnected,
  dropPgBossSchema,
  openTestDatabase,
  reinstallPgBossSchema,
  stateOf,
} from './database.ts'
import { captureLogs } from './logs.ts'
import { until } from './until.ts'

/* Shutdown in two phases: `stop` closes intake, `close` closes sending and connections. A network break in
   each of them is in deadline.test.ts, SIGTERM to the built server is in app.test.ts. */

setDefaultTimeout(30_000)

const database = await openTestDatabase(80)
const { client } = database
captureLogs()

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
  outer: FAST,
  inner: FAST,
  'report.daily': { ...SCHEDULE_TICK, expireInSeconds: 300 },
})
const SCHEDULES = defineSchedules({ 'report.daily': { cron: '15 4 * * *', missed: 'once' } }, QUEUES)

/* Each case has its own name: by it, the connections of exactly this bus are visible in `pg_stat_activity`. */
const createTestJobs = (name: string, consumes?: () => boolean) =>
  createJobs({ name, queues: QUEUES, schedules: SCHEDULES, url: () => database.url, consumes })
type TestJobs = ReturnType<typeof createTestJobs>

const FLAGS = ['NUXT_WORKERS', 'NUXT_TEST_MODE', 'NUXT_JOBS_SCHEDULE'] as const
const saved = { ...process.env }
beforeEach(async () => {
  for (const flag of FLAGS) delete process.env[flag]
  await reinstallPgBossSchema(database)
})
afterAll(async () => {
  Object.assign(process.env, saved)
  await client.end()
})

/* The signal caught the pod in the middle of a handler: it runs for another second and a half,
   then enqueues the next job. */
async function podMidJob(name: string) {
  const jobs = createTestJobs(name)
  const started = Promise.withResolvers<void>()
  const next: (string | null)[] = []
  await jobs.work('outer', z.object({}), async () => {
    started.resolve()
    await Bun.sleep(1_500)
    next.push(await jobs.send('inner', {}))
  })
  const outer = await jobs.send('outer', {})
  await started.promise
  const states = () => Promise.all([outer, ...next].map((id) => stateOf(database, id)))
  return { jobs, states }
}

/* A live pod wrote the schedule, then nobody ran it for two days: the very first pass will put the
   missed tick into the queue. */
async function leaveOverdueSchedule(): Promise<void> {
  const live = createTestJobs('late')
  await live.get()
  await live.close(1_000)
  await client`update pgboss.schedule set created_on = now() - interval '3 days', sent_on = now() - interval '2 days'`
  await client`update pgboss.version set cron_on = now() - interval '2 days', flow_on = null`
  await client`delete from pgboss.job`
}

/* When the schedules and supervision last ran. */
const lastPasses = async (): Promise<object[]> => [
  ...(await client<object[]>`select cron_on, flow_on from pgboss.version`),
]

/* A bus whose pg-boss throws on stop. */
async function brokenOnStop(name: string): Promise<TestJobs> {
  const jobs = createTestJobs(name)
  spyOn(await jobs.get(), 'stop').mockRejectedValueOnce(new Error('поломка остановки'))
  return jobs
}

describe('stop: приём закрыт, отправка работает', () => {
  it('обработчик, которого ждёт остановка, ставит следующую задачу; отправка идёт через тот же экземпляр', async () => {
    const { jobs, states } = await podMidJob('caught')
    const boss = await jobs.get()

    const stopping = jobs.stop(20_000)
    expect(jobs.stop(1)).toBe(stopping)
    await stopping

    expect(await states()).toEqual(['completed', 'created'])
    expect(await jobs.get()).toBe(boss)
    await jobs.close(1_000)
  })

  it('задача не уложилась в срок: её сигнал сработал, она ушла на повтор, остановка не бросает', async () => {
    const jobs = createTestJobs('expire')
    const started = Promise.withResolvers<AbortSignal>()
    await jobs.work('outer', z.object({}), async (_body, { signal }) => {
      started.resolve(signal)
      await Promise.withResolvers<void>().promise
    })
    const id = await jobs.send('outer', {})
    const signal = await started.promise

    await jobs.stop(1_000)

    expect(signal.aborted).toBe(true)
    expect(await stateOf(database, id)).toBe('retry')
    await jobs.close(1_000)
  })

  it.each<[string, (jobs: TestJobs) => Promise<void>]>([
    ['шину не поднимали', async () => {}],
    [
      'старт до сигнала сорвался',
      async (jobs) => {
        await dropPgBossSchema(database)
        await expect(jobs.get()).rejects.toThrow('pg-boss is not installed')
        await reinstallPgBossSchema(database)
      },
    ],
  ])('%s: задача в базе, а ни потребителей, ни надзора, ни расписаний у шины нет', async (_name, before) => {
    process.env.NUXT_JOBS_SCHEDULE = '1'
    const jobs = createTestJobs('late')
    await before(jobs)
    await leaveOverdueSchedule()
    const passes = await lastPasses()
    await jobs.stop(1_000)

    const id = await jobs.send('inner', {})

    const boss = await jobs.get()
    await expect(boss.work('inner', async () => {})).rejects.toThrow('stopped')
    expect(await jobs.work('inner', z.object({}), async () => {})).toBe(false)
    expect(jobs.startupBarrier()).toBe(false)
    /* Longer than the polling and the immediate passes with which pg-boss starts schedules and supervision. */
    await Bun.sleep(1_000)
    expect([...(await client`select id, state from pgboss.job`)]).toEqual([{ id, state: 'created' }])
    expect(await lastPasses()).toEqual(passes)
    await jobs.close(1_000)

    /* And the tick was waiting: the next live pod enqueues it immediately. */
    const next = createTestJobs('late')
    await next.get()
    await until('пропущенный тик', async () => {
      const ticks = await client`select 1 from pgboss.job where name = 'report.daily'`
      return ticks.length === 1 ? true : undefined
    })
    await next.close(1_000)
  })

  /* During a rollout the new pod comes up first, and the old one enqueues its first job only after that. */
  it.each<[string, boolean, (old: TestJobs) => Promise<void>]>([
    ['получил сигнал', true, (old) => old.stop(1_000)],
    ['только отправляет', false, async () => {}],
  ])(
    'новый релиз свёл очереди и расписания к своему реестру, а старый под %s: откатить их он не может, недостающую очередь заводит',
    async (_name, consumes, before) => {
      process.env.NUXT_JOBS_SCHEDULE = '1'
      const { outer: _, ...queues } = QUEUES
      const next = createJobs({
        name: 'rollout',
        queues: defineQueues({ ...queues, inner: { ...FAST, retryLimit: 5 } }),
        schedules: defineSchedules({ 'report.daily': { cron: '30 5 * * *', missed: 'once' } }, QUEUES),
        url: () => database.url,
      })
      await next.get()
      await next.close(1_000)
      /* The new package could have configured the service queue too. */
      await client`update pgboss.queue set retention_seconds = 777 where name = 'rollout.lost'`
      const registry = async (): Promise<object[]> => [
        ...(await client<object[]>`
        select name, retry_limit, retention_seconds from pgboss.queue where name <> 'outer' order by name`),
        ...(await client<object[]>`select name, cron from pgboss.schedule`),
      ]
      const settled = await registry()
      const old = createTestJobs('rollout', () => consumes)
      await before(old)

      const ids = await Promise.all([old.send('inner', {}), old.send('outer', {})])

      expect(await Promise.all(ids.map((id) => stateOf(database, id)))).toEqual(['created', 'created'])
      expect(await registry()).toEqual(settled)
      await old.close(1_000)
    },
  )

  it.each([
    ['поднятая шина', true],
    ['шина, которую не поднимали', false],
  ])('%s: задача в транзакции вызывающего живёт и умирает вместе с ней', async (_name, up) => {
    const jobs = createTestJobs('transaction')
    if (up) await jobs.get()
    await jobs.stop(1_000)
    const db = drizzle({ client })
    const sent: (string | null)[] = []
    const sendIn = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]): Promise<void> => {
      sent.push(await jobs.send('inner', {}, { db: fromDrizzle(tx, sql) }))
    }

    await db.transaction(sendIn)
    await db
      .transaction(async (tx) => {
        await sendIn(tx)
        tx.rollback()
      })
      .catch(() => undefined)

    expect(sent.every(Boolean)).toBe(true)
    expect(await Promise.all(sent.map((id) => stateOf(database, id)))).toEqual(['created', undefined])
    await jobs.close(1_000)
  })

  /* The project was updated but did not call `close`: neither a timer nor a connection
     must keep the process alive. */
  it('скрипт, который зовёт только `stop`, выходит сам, и задача его в базе', async () => {
    const script = Bun.spawn([process.execPath, join(import.meta.dir, 'forgetful-script.ts'), database.url], {
      stdout: 'ignore',
      stderr: 'inherit',
    })

    const code = await Promise.race([script.exited, Bun.sleep(10_000)])
    script.kill()

    expect(code).toBe(0)
    expect([...(await client`select name, state from pgboss.job`)]).toEqual([{ name: 'mail.send', state: 'created' }])
  })
})

describe('close: отправка и соединения закрыты', () => {
  it('новой отправке — отказ с первого же мига, соединений нет, повторный вызов получает то же закрытие', async () => {
    const jobs = createTestJobs('closed')
    await jobs.send('inner', {})
    await jobs.stop(1_000)
    expect(await connections(database, 'closed')).toBeGreaterThan(0)

    const closing = jobs.close(5_000)
    await expect(jobs.send('inner', {})).rejects.toThrow('шина задач закрыта')
    await expect(jobs.get()).rejects.toThrow('шина задач закрыта')
    expect(jobs.close(5_000)).toBe(closing)
    await closing

    await disconnected(database, 'closed')
    expect(await client`select 1 from pgboss.job`).toHaveLength(1)
  })

  it.each([
    ['на поднятой шине', true],
    ['на шине, которую под неё поднимают', false],
  ])('отправка %s, начатая раньше, доходит до базы', async (_name, up) => {
    const jobs = createTestJobs('slow')
    if (up) await jobs.get()
    await jobs.stop(1_000)
    const locked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const holder = client.begin(async (tx) => {
      await tx`lock table pgboss.queue, pgboss.job in access exclusive mode`
      locked.resolve()
      await release.promise
    })
    await locked.promise

    const sent = jobs.send('inner', {})
    const closing = jobs.close(20_000)
    await Bun.sleep(1_000)
    release.resolve()
    await holder

    expect(await stateOf(database, await sent)).toBe('created')
    await closing
    await disconnected(database, 'slow')
  })

  it('без `stop` сначала останавливает: обработчик доигрывает, и поставленная им задача в базе', async () => {
    const { jobs, states } = await podMidJob('script')

    await jobs.close(20_000)

    expect(await states()).toEqual(['completed', 'created'])
    await disconnected(database, 'script')
  })

  it('остановка ещё идёт, и срок у неё длиннее: закрытие ждёт её не дольше своего', async () => {
    const jobs = createTestJobs('impatient')
    const started = Promise.withResolvers<void>()
    await jobs.work('outer', z.object({}), async () => {
      started.resolve()
      await Promise.withResolvers<void>().promise
    })
    await jobs.send('outer', {})
    await started.promise
    void jobs.stop(60_000)

    const startedAt = performance.now()
    await jobs.close(3_000)

    expect(performance.now() - startedAt).toBeLessThan(3_000)
    await expect(jobs.send('inner', {})).rejects.toThrow('шина задач закрыта')
    await disconnected(database, 'impatient')
  })

  it('остановка сломалась: соединения всё равно закрыты, а об ошибке вызывающий узнаёт один раз', async () => {
    const alone = await brokenOnStop('alone')
    await expect(alone.close(1_000)).rejects.toThrow('поломка остановки')
    await disconnected(database, 'alone')

    const phased = await brokenOnStop('phased')
    await expect(phased.stop(1_000)).rejects.toThrow('поломка остановки')
    await phased.close(1_000)
    await disconnected(database, 'phased')
  })

  it('шина, которую не поднимали, закрывается сразу и больше не встаёт', async () => {
    const jobs = createTestJobs('idle')

    await jobs.close(1_000)

    await expect(jobs.get()).rejects.toThrow('шина задач закрыта')
    expect(await connections(database, 'idle')).toBe(0)
  })
})
