import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import type { PgBoss } from 'pg-boss'

import { createBus } from '../../src/jobs/bus.ts'
import { openBusPool } from '../../src/jobs/connection.ts'
import { openBusDatabase } from '../../src/jobs/database.ts'
import { ensureQueues, ensureSchedules, type QueueSpec, SCHEDULE_TICK } from '../../src/jobs/index.ts'
import { openTestDatabase, reinstallPgBossSchema } from './database.ts'

/* Reconciling the database with the registries on bus startup: a real pg-boss on a real Postgres. */

const database = await openTestDatabase(72)
const { client } = database
const db = openBusDatabase(() => openBusPool(database.url, 'reconcile'))

let boss: PgBoss

beforeAll(async () => {
  await reinstallPgBossSchema(database)
  boss = createBus({ db, supervise: false, schedule: false })
  await boss.start()
})
afterAll(async () => {
  await boss.stop({ graceful: false, close: true, timeout: 1_000 })
  await db.close(5)
  await client.end()
})

const MAIL: QueueSpec = {
  expireInSeconds: 120,
  retentionSeconds: 3_600,
  deleteAfterSeconds: 7_200,
  retryLimit: 2,
  retryDelay: 2,
  retryBackoff: true,
  retryDelayMax: 30,
  heartbeatSeconds: 20,
  pollingIntervalSeconds: 1,
}

describe('очереди', () => {
  it('новая создаётся со всеми опциями реестра', async () => {
    await ensureQueues(boss, { 'mail.new': MAIL, 'tick.new': { ...SCHEDULE_TICK, expireInSeconds: 300 } })

    expect(await boss.getQueue('mail.new')).toMatchObject({
      policy: 'standard',
      expireInSeconds: 120,
      retentionSeconds: 3_600,
      deleteAfterSeconds: 7_200,
      retryLimit: 2,
      retryDelay: 2,
      retryBackoff: true,
      retryDelayMax: 30,
      heartbeatSeconds: 20,
    })
    expect(await boss.getQueue('tick.new')).toMatchObject({ policy: 'exclusive', retryLimit: 0, expireInSeconds: 300 })
  })

  /* `createQueue` does not touch an existing queue: without an update, a registry edit would never reach the database. */
  it('правка реестра доезжает до существующей очереди, снятые потолок паузы и отметка — тоже', async () => {
    await ensureQueues(boss, { 'mail.edited': MAIL })
    const { retryDelayMax: _max, heartbeatSeconds: _heartbeat, ...required } = MAIL

    await ensureQueues(boss, { 'mail.edited': { ...required, retryLimit: 5, expireInSeconds: 60 } })

    const queue = await boss.getQueue('mail.edited')
    expect(queue).toMatchObject({ retryLimit: 5, expireInSeconds: 60, retryDelay: 2 })
    expect([queue?.retryDelayMax ?? null, queue?.heartbeatSeconds ?? null]).toEqual([null, null])
  })

  it('другая политика у существующей очереди — отказ старта с её именем', async () => {
    await ensureQueues(boss, { 'tick.policy': MAIL })

    await expect(
      ensureQueues(boss, { 'tick.policy': { ...SCHEDULE_TICK, expireInSeconds: 300 }, 'mail.fine': MAIL }),
    ).rejects.toThrow('очередь tick.policy: политика в базе «standard», в реестре «exclusive»')
  })

  it('несколько подов стартуют разом: каждая очередь одна', async () => {
    const queues = { 'race.a': MAIL, 'race.b': MAIL }

    await Promise.all(Array.from({ length: 4 }, () => ensureQueues(boss, queues)))

    const rows = await client<Array<{ name: string }>>`
      select name from pgboss.queue where name like 'race.%' order by name`
    expect(rows.map(({ name }) => name)).toEqual(['race.a', 'race.b'])
  })
})

const scheduleRows = () => client`
  select name, key, cron, timezone, data, options->>'missed' as missed from pgboss.schedule
  order by name collate "C", key`

describe('расписания', () => {
  const OWNER = 'my-app'
  const TICK: QueueSpec = { ...SCHEDULE_TICK, expireInSeconds: 300 }
  const SCHEDULES = {
    'sla.check': { cron: '*/10 * * * *', missed: 'skip' },
    'assets.gc': { cron: '40 4 * * *', missed: 'once' },
  } as const

  beforeEach(async () => {
    await ensureQueues(boss, { 'sla.check': TICK, 'assets.gc': TICK })
    await client`delete from pgboss.schedule`
  })

  it('пустая база: записан весь реестр — время UTC, ключ владельца, тело тика; повторный старт не пишет ничего', async () => {
    const first = await ensureSchedules(boss, SCHEDULES, OWNER)
    const written = [...(await scheduleRows())]
    const second = await ensureSchedules(boss, SCHEDULES, OWNER)

    expect(first).toEqual({ written: ['sla.check', 'assets.gc'], removed: [], doubled: [] })
    expect(written).toEqual([
      { name: 'assets.gc', key: OWNER, cron: '40 4 * * *', timezone: 'UTC', data: { v: 1 }, missed: 'once' },
      { name: 'sla.check', key: OWNER, cron: '*/10 * * * *', timezone: 'UTC', data: { v: 1 }, missed: 'skip' },
    ])
    expect(second).toEqual({ written: [], removed: [], doubled: [] })
  })

  /* A foreign key under our name is most often the bus's former name: startup must report it, it does not remove such rows itself. */
  it('правка строки руками чинится, снятое из реестра снимается, чужие строки не трогаются, но названы', async () => {
    await ensureSchedules(boss, SCHEDULES, OWNER)
    await client`update pgboss.schedule set cron = '*/5 * * * *' where name = 'sla.check'`
    await boss.schedule('sla.check', '0 0 * * *', { v: 1 }, { tz: 'UTC', key: 'manual' })
    await boss.schedule('assets.gc', '0 0 * * *', { v: 1 }, { tz: 'UTC' })

    expect(await ensureSchedules(boss, { 'sla.check': SCHEDULES['sla.check'] }, OWNER)).toEqual({
      written: ['sla.check'],
      removed: ['assets.gc'],
      doubled: ['sla.check (ключ «manual»)'],
    })

    expect((await scheduleRows()).map(({ name, key, cron }) => [name, key, cron])).toEqual([
      ['assets.gc', '', '0 0 * * *'],
      ['sla.check', 'manual', '0 0 * * *'],
      ['sla.check', OWNER, '*/10 * * * *'],
    ])
  })

  /* The "extra" rows cannot be computed from a truncated page: our own rows may be left beyond its edge. */
  it('строк больше, чем отдаёт pg-boss за раз, — отказ, а не сведение наугад', async () => {
    await client`
      insert into pgboss.schedule (name, key, cron) select 'sla.check', 'other-' || n, '0 0 * * *'
      from generate_series(1, 1000) n`

    await expect(ensureSchedules(boss, SCHEDULES, OWNER)).rejects.toThrow('сверка невозможна')
  })
})
