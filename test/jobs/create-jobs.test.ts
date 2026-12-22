import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import type { NitroAppPlugin } from 'nitro/types'
import { z } from 'zod'

import { createJobs, defineQueues, defineSchedules, type JobInfo, SCHEDULE_TICK } from '../../src/jobs/index.ts'
import { dropPgBossSchema, openTestDatabase, reinstallPgBossSchema } from './database.ts'
import { captureLogs } from './logs.ts'
import { until } from './until.ts'

/* Шина целиком, какой её видит приложение: настоящий pg-boss на настоящем Postgres. */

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

/* Имя — своё на каждый случай: по нему в `pg_stat_activity` видно соединения именно этой шины. */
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

async function connections(name: string): Promise<number> {
  const rows = await client`
    select 1 from pg_stat_activity
    where datname = current_database() and application_name = ${`${name}:pgboss`}`
  return rows.length
}

async function schedulesAfterStart(name: string, consumes?: () => boolean): Promise<object[]> {
  const jobs = createTestJobs(name, consumes)
  await jobs.get()
  await jobs.stop(1_000)
  return [...(await client<object[]>`select name, key from pgboss.schedule`)]
}

describe('старт', () => {
  /* Под стартует раньше мигратора и повторяет старт; пул на каждую попытку копил бы соединения до конца процесса. */
  it('схемы нет — отказ, и соединения попыток не копятся; схема появилась — та же шина встаёт и заводит очереди', async () => {
    await dropPgBossSchema(database)
    const jobs = createTestJobs('start')

    await Array.fromAsync([1, 2, 3, 4, 5], () => expect(jobs.get()).rejects.toThrow('pg-boss is not installed'))
    expect(await connections('start')).toBeLessThanOrEqual(3)
    expect(jobs.startupBarrier()).toBe(false)

    await reinstallPgBossSchema(database)
    const [boss, same] = await Promise.all([jobs.get(), jobs.get()])

    expect(same).toBe(boss)
    expect(jobs.startupBarrier()).toBe(true)
    const queues = await client<Array<{ name: string }>>`select name from pgboss.queue order by name`
    expect(queues.map(({ name }) => name)).toEqual(['mail.rare', 'mail.send', 'report.daily', 'start.lost'])
    await jobs.stop(1_000)
  })

  it('расписания пишет только процесс, который их ведёт', async () => {
    await reinstallPgBossSchema(database)

    expect(await schedulesAfterStart('no-schedules')).toEqual([])
    process.env.NUXT_JOBS_SCHEDULE = '1'
    expect(await schedulesAfterStart('sender', () => false)).toEqual([])
    expect(await schedulesAfterStart('schedules')).toEqual([{ name: 'report.daily', key: 'schedules' }])
  })

  it('имя, которым не назвать ключ расписания, — отказ сразу', () => {
    expect(() => createJobs({ name: 'my app', queues: QUEUES })).toThrow('имя шины «my app»')
  })
})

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
  })
  beforeEach(() => {
    attempts.length = 0
    plan.length = 0
  })
  afterAll(() => jobs.stop(1_000))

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

    expect(await settled(id)).toEqual({ state: 'failed', retry_count: 2, output: { reason: '421 временный отказ' } })
    expect(logs.of('error')).toEqual([
      {
        message: 'mail.send: попытки исчерпаны, задача провалена',
        jobId: id,
        attempt: 3,
        attempts: 3,
        reason: '421 временный отказ',
      },
    ])
  })

  it('тело не по схеме: failed без повторов и без вызова обработчика, поля названы', async () => {
    const id = await jobs.send('mail.send', { v: 2 })

    expect(await settled(id)).toMatchObject({ state: 'failed', retry_count: 0, output: { reason: 'invalid_payload' } })
    expect(attempts).toEqual([])
    expect(logs.of('error')).toMatchObject([
      { jobId: id, issues: [expect.stringContaining('v: '), expect.stringContaining('subject: ')] },
    ])
  })

  it('очереди вне реестра нет ни для отправки, ни для потребителя', async () => {
    // @ts-expect-error — имя очереди проверяет и компилятор
    await expect(jobs.send('mail.sent', {})).rejects.toThrow('mail.sent')
    // @ts-expect-error — то же у потребителя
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
  await jobs.stop(1_000)

  expect(logs.of('error')).toEqual([])
  expect(logs.of('info')).toContainEqual(
    expect.objectContaining({ message: 'mail.send: попытки исчерпаны, задача провалена' }),
  )
})

/* Опрос `mail.rare` — раз в минуту: видно, кто разбудил воркер. */
describe('отправка будит воркер очереди в своём процессе', () => {
  const jobs = createTestJobs('wake')

  beforeAll(async () => {
    await reinstallPgBossSchema(database)
    await jobs.work('mail.rare', z.object({}), async () => {})
    /* После неё воркер точно спит до опроса. */
    await settled(await jobs.send('mail.rare', {}))
  })
  afterAll(() => jobs.stop(1_000))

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

describe('остановка', () => {
  beforeEach(() => reinstallPgBossSchema(database))

  /* Итог идущей задачи пишется через пул шины: закрытый раньше времени, он потерял бы итог, и письмо ушло бы второй раз. */
  it('ждёт идущую задачу, записывает её итог и только потом закрывает пул; повторный вызов ждёт ту же остановку', async () => {
    const jobs = createTestJobs('drain')
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    await jobs.work('mail.send', z.object({}), async () => {
      started.resolve()
      await release.promise
      return { sent: true }
    })
    const id = await jobs.send('mail.send', {})
    await started.promise

    const stopping = Promise.all([jobs.stop(20_000), jobs.stop(20_000)])
    await expect(jobs.send('mail.send', {})).rejects.toThrow('шина задач остановлена')
    /* Второй вызов со своей остановкой закрыл бы пул за это время. */
    await Bun.sleep(300)
    expect(await jobRow(id)).toMatchObject({ state: 'active' })
    expect(await connections('drain')).toBeGreaterThan(0)

    release.resolve()
    await stopping

    expect(await jobRow(id)).toMatchObject({ state: 'completed', output: { sent: true } })
    await until('закрытие соединений', async () => ((await connections('drain')) === 0 ? true : undefined))
    await expect(jobs.get()).rejects.toThrow('шина задач остановлена')
  })

  it('задача не уложилась в срок: её сигнал сработал, она ушла на повтор, остановка не бросает', async () => {
    const jobs = createTestJobs('expire')
    const started = Promise.withResolvers<AbortSignal>()
    await jobs.work('mail.send', z.object({}), async (_body, { signal }) => {
      started.resolve(signal)
      await Promise.withResolvers<void>().promise
    })
    const id = await jobs.send('mail.send', {})
    const signal = await started.promise

    await jobs.stop(1_000)

    expect(signal.aborted).toBe(true)
    expect(await jobRow(id)).toMatchObject({ state: 'retry' })
  })

  it('шина, которую не поднимали, останавливается сразу и больше не встаёт', async () => {
    const jobs = createTestJobs('idle')

    await jobs.stop(1_000)

    await expect(jobs.get()).rejects.toThrow('шина задач остановлена')
    expect(await connections('idle')).toBe(0)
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
    await until('закрытие соединений', async () => ((await connections('plugin')) === 0 ? true : undefined))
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
      expect(await connections('lazy')).toBe(0)

      const id = await jobs.send('report.daily', { v: 1 })
      await Bun.sleep(1_000)
      expect(await jobRow(id)).toMatchObject({ state: 'created' })
      expect(handled).toEqual([])
      await jobs.stop(1_000)
    },
  )
})
