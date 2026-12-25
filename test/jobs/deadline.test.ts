import { afterAll, afterEach, beforeEach, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test'

import { openBusPool } from '../../src/jobs/connection.ts'
import { DEADLINE_MS as PROD_DEADLINE_MS, openBusDatabase } from '../../src/jobs/database.ts'
import { ASSETS_ROTATION, type JobHandler, SCHEDULE_TICK } from '../../src/jobs/index.ts'
import { openTestDatabase, reaches, reinstallPgBossSchema } from './database.ts'
import { type Gate, openGate } from './gate.ts'
import { captureLogs } from './logs.ts'
import { LOST, type PodOptions, QUEUE_NAMES, startPod } from './pod.ts'
import { until } from './until.ts'

/* The network to the database died silently: connections are open, no replies come. Between the pod and a
   real Postgres stands a gate that can do this; the query deadline is shortened. */

setDefaultTimeout(40_000)

const database = await openTestDatabase(77)
const { client } = database
const logs = captureLogs()

const succeed = async (): Promise<void> => {}

const DEADLINE_MS = 1_000
let gate: Gate
type Pod = ReturnType<typeof startPod>
const pods: Pod[] = []

beforeEach(async () => {
  await reinstallPgBossSchema(database)
  gate = await openGate(database.url)
  logs.clear()
})
afterEach(async () => {
  await Promise.all(pods.splice(0).map((started) => started.close(1_000)))
  await gate.stop()
  /* The server runs the query of an abandoned connection to the end, and its snapshot would hold up the next test. */
  await client`
    select pg_terminate_backend(pid) from pg_stat_activity
    where datname = current_database() and application_name = 'pod:pgboss'`
})
afterAll(() => client.end())

/* All three pool connections are working. Merely open ones are not enough: the gate still sees the old
   muted ones for a moment after the pool is replaced. */
const allConnected = (): Promise<true> => until('три соединения', async () => (gate.alive() === 3 ? true : undefined))

/* A pod behind the gate; returned once it polls all queues and holds all three connections. */
async function podBehindGate(handler: JobHandler<object>, options: PodOptions = { deadlineMs: DEADLINE_MS }) {
  const started = startPod(gate.url, handler, options)
  pods.push(started)
  await logs.attached([...QUEUE_NAMES, LOST])
  await allConnected()
  return started
}

/* A pod with a healthy network: enqueues jobs, and with `consumes` also runs supervision. */
function healthyPod(handler: JobHandler<object> = succeed, consumes = false): Pod {
  const started = startPod(database.url, handler, { consumes })
  pods.push(started)
  return started
}

const reopenings = (): number =>
  logs.of('info').filter(({ message }) => message === 'база не ответила в срок, соединения шины открываются заново')
    .length

/* A handler that waits for the go-ahead and counts how many copies of it run at the same time. */
function heldHandler() {
  const release = Promise.withResolvers<void>()
  const seen = { runs: 0, running: 0, peak: 0 }
  const handler = async (): Promise<void> => {
    seen.runs += 1
    seen.running += 1
    seen.peak = Math.max(seen.peak, seen.running)
    await release.promise
    seen.running -= 1
  }
  return { handler, seen, release: release.resolve }
}

/* Supervision without pause: takes the job off the same second its heartbeat dies. */
async function superviseUntil(boss: Awaited<ReturnType<Pod['get']>>, queue: string, deadline: number): Promise<void> {
  if (Date.now() > deadline) return
  await client`update pgboss.queue set monitor_claim_on = null where name = ${queue}`
  await boss.supervise(queue)
  return superviseUntil(boss, queue, deadline)
}

describe('тик посреди обрыва', () => {
  /* Production scaled down 15 times: heartbeat 12 s, query deadline 4 s, an outage of two thirds of the
     heartbeat and a handshake hung right at its very end. With beats every 6 or 4 s such an outage eats every
     one of them: from the 12th second the heartbeat is dead. */
  it('обрыв в две трети отметки: тик не снят, исполнен один раз, второй рядом не начат', async () => {
    const { handler, seen, release } = heldHandler()
    const { promise: started, resolve: start } = Promise.withResolvers<number>()
    const live = await podBehindGate(
      async () => {
        start(Date.now())
        await handler()
      },
      { deadlineMs: 4_000 },
    )
    const id = await live.send('tick.pulse', {})
    const startedAt = await started
    const healthy = healthyPod(handler, true)
    const boss = await healthy.get()

    await Bun.sleep(startedAt + 3_700 - Date.now())
    gate.blackout()
    await Bun.sleep(startedAt + 12_400 - Date.now())
    gate.lift()
    await superviseUntil(boss, 'tick.pulse', startedAt + 14_000)

    expect(await healthy.send('tick.pulse', {})).toBeNull()
    release()
    await reaches(database, id, 'completed')
    await boss.drain(LOST)
    expect(seen).toEqual({ runs: 1, running: 0, peak: 1 })
    expect(logs.of('error')).toEqual([])
    expect(logs.of('info').map(({ message }) => message)).not.toContain('tick.pulse: задача потеряна')
  })

  it.each([
    ['SCHEDULE_TICK', SCHEDULE_TICK],
    ['ASSETS_ROTATION', ASSETS_ROTATION],
  ])('%s: две трети отметки длиннее срока запроса, и смену пула она переживает', (_name, { heartbeatSeconds }) => {
    expect((heartbeatSeconds * 2) / 3).toBeGreaterThan(PROD_DEADLINE_MS / 1_000)
  })
})

describe('соединения онемели', () => {
  it('все три заняты опросом: после срока под берёт задачу на новых, пул сменился раз, Sentry молчит', async () => {
    await podBehindGate(succeed)
    const sender = healthyPod()
    await sender.get()

    gate.silence()
    await Bun.sleep(DEADLINE_MS / 2)
    const startedAt = performance.now()
    await reaches(database, await sender.send('mail.send', {}), 'completed')

    /* Nobody waits for the old pool to close: otherwise seconds would be added. */
    expect(performance.now() - startedAt).toBeLessThan(4_000)
    expect(reopenings()).toBe(1)
    expect(logs.of('error')).toEqual([])
  })

  it.each(['everything', 'answers'] as const)(
    'посреди обработчика (пропадает: %s): он исполнен один раз, а итог записан на новых соединениях',
    async (lost) => {
      const { handler, seen, release } = heldHandler()
      const live = await podBehindGate(handler)
      const id = await live.send('mail.send', {})
      await reaches(database, id, 'active')
      await until('обработчик', async () => (seen.running === 1 ? true : undefined))

      gate.silence(lost)
      release()

      await reaches(database, id, 'completed')
      expect(seen).toEqual({ runs: 1, running: 0, peak: 1 })
      expect(logs.of('error')).toEqual([])
    },
  )

  it('новых соединений тоже нет: итог записать некуда, и о потере сообщает здоровый под', async () => {
    const { handler, seen, release } = heldHandler()
    const cutOff = await podBehindGate(handler)
    const id = await cutOff.send('mail.send', {})
    await reaches(database, id, 'active')
    await until('обработчик', async () => (seen.running === 1 ? true : undefined))

    gate.blackout()
    release()
    await Bun.sleep(DEADLINE_MS * 2)
    await client`update pgboss.job set started_on = started_on - interval '1 hour' where id = ${id}`
    logs.clear()
    const healthy = healthyPod(succeed, true)
    await (await healthy.get()).supervise()
    await logs.attached([LOST])
    await (await healthy.get()).drain(LOST)

    expect(logs.of('error')).toEqual([
      { message: 'mail.send: задача потеряна', jobId: id, attempts: 1, reason: 'job timed out' },
    ])
    expect(seen).toEqual({ runs: 1, running: 0, peak: 1 })
  })

  /* bun test itself counts an unhandled rejection of an abandoned query as a test failure. */
  it('десять раз подряд: соединений не прибавляется, работают все воркеры', async () => {
    const live = await podBehindGate(succeed, { deadlineMs: 200 })

    for (let round = 1; round <= 10; round += 1) {
      gate.silence()
      await until(`смена пула ${String(round)}`, async () => (reopenings() >= round ? true : undefined))
      await allConnected()
    }
    /* In every queue: a worker whose query did not fail along with the pool would never wake up again. */
    const jobs = await Promise.all(QUEUE_NAMES.map((queue) => live.send(queue, {})))
    await Promise.all(jobs.map((id) => reaches(database, id, 'completed')))

    expect(gate.connections()).toBeLessThanOrEqual(3)
    /* Each new pool means no more than three connections. */
    expect(gate.accepted()).toBeLessThanOrEqual(3 * (reopenings() + 1))
  })
})

describe('смена пула', () => {
  /* The driver rejects the queries of an abandoned pool immediately; here it lags, and the second query's
     deadline expires when the new pool is already in place. */
  it('запоздалый срок старого пула нового не трогает', async () => {
    const old = openBusPool(gate.url, 'pod')
    const close = old.close.bind(old)
    spyOn(old, 'close').mockImplementation(async (options) => {
      await Bun.sleep(300)
      await close(options)
    })
    const pools = [old, openBusPool(database.url, 'pod')]
    const db = openBusDatabase(
      () => pools.shift() ?? openBusPool('postgres://user:password@127.0.0.1:1/db', 'pod'),
      200,
    )
    await db.executeSql('select 1')
    gate.silence()

    const first = db.executeSql('select 1').catch(() => undefined)
    await Bun.sleep(100)
    const second = db.executeSql('select 1').catch(() => undefined)
    await until('новый пул', async () => (reopenings() === 1 ? true : undefined))
    expect((await db.executeSql('select 1 as one')).rows).toEqual([{ one: 1 }])
    await Promise.all([first, second])

    expect((await db.executeSql('select 2 as two')).rows).toEqual([{ two: 2 }])
    expect(reopenings()).toBe(1)
    await db.close(5)
  })

  it('после закрытия новый пул не открывается, даже если старый уже брошен', async () => {
    const db = openBusDatabase(() => openBusPool(gate.url, 'pod'), 200)
    await db.executeSql('select 1')
    gate.silence()
    await expect(db.executeSql('select 1')).rejects.toMatchObject({ code: 'ERR_POSTGRES_CONNECTION_CLOSED' })

    await db.close(5)

    await expect(db.executeSql('select 1')).rejects.toMatchObject({ code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
    expect(gate.alive()).toBe(0)
  })
})

describe('соединение живо, а запрос дольше срока', () => {
  /* The last one is maintenance: its own deadline is ten times longer, but it shares the pool. */
  it('рвётся весь пул, и один раз, сколько бы запросов ни ждало; следующий запрос идёт по новому', async () => {
    const live = startPod(gate.url, succeed, { consumes: false, deadlineMs: 300 })
    pods.push(live)
    const db = (await live.get()).getDb()
    const texts = [...Array.from({ length: 4 }, () => 'select pg_sleep(5)'), 'begin; select pg_sleep(5); commit']

    const startedAt = performance.now()
    const slow = await Promise.allSettled(texts.map((text) => db.executeSql(text)))

    expect(performance.now() - startedAt).toBeLessThan(2_000)
    expect(slow).toEqual(
      texts.map(() => ({
        status: 'rejected',
        reason: expect.objectContaining({ code: 'ERR_POSTGRES_CONNECTION_CLOSED' }),
      })),
    )
    expect(reopenings()).toBe(1)
    expect((await db.executeSql('select 1 as one')).rows).toEqual([{ one: 1 }])
  })

  it('сценарий обслуживания длиннее срока доходит до конца', async () => {
    const live = startPod(gate.url, succeed, { consumes: false, deadlineMs: 300 })
    pods.push(live)
    const db = (await live.get()).getDb()

    await expect(db.executeSql('begin; select pg_sleep(0.9); commit')).resolves.toBeDefined()
    expect(reopenings()).toBe(0)
  })

  /* An index rebuild waits for everyone holding the table: with the common deadline it would never
     finish on a live database. */
  it('перестройка индексов — тоже, хотя ждать чужой транзакции пришлось втрое дольше', async () => {
    const live = startPod(gate.url, succeed, { consumes: false, deadlineMs: 300 })
    pods.push(live)
    const boss = await live.get()
    const files = async (): Promise<unknown[]> => [
      ...(await client`select relfilenode from pg_class where relname = 'job_common_pkey'`),
    ]
    const before = await files()

    const holder = await client.reserve()
    await holder`begin`
    await holder`lock table pgboss.job_common in row exclusive mode`
    const pass = boss.supervise(undefined, { reindex: { force: true } })
    await Bun.sleep(900)
    expect(await files()).toEqual(before)
    await holder`commit`
    holder.release()
    await pass

    expect(await files()).not.toEqual(before)
    expect(reopenings()).toBe(0)
  })
})

/* Longer than pg-boss itself keeps retrying the write of the result. */
const RESTART_MS = 5_000

/* The handler has finished, but the pooler is gone: it will be back in five seconds. */
async function restartMidJob(handler: JobHandler<object>) {
  const { handler: held, seen, release } = heldHandler()
  const live = await podBehindGate(
    async (body, job) => {
      await held()
      await handler(body, job)
    },
    { deadlineMs: 20_000 },
  )
  const id = await live.send('mail.send', {})
  await until('обработчик', async () => (seen.running === 1 ? true : undefined))

  await gate.down()
  release()
  await Bun.sleep(RESTART_MS)
  await gate.up()
  return { live, id, seen }
}

describe('пулер перезапускается, когда обработчик уже закончил', () => {
  it('итог записан, второго запуска нет, Sentry молчит', async () => {
    const { live, id, seen } = await restartMidJob(succeed)

    await reaches(database, id, 'completed')
    await (await live.get()).drain(LOST)
    expect(seen).toEqual({ runs: 1, running: 0, peak: 1 })
    expect(logs.of('error')).toEqual([])
  })

  it('обработчик отказал: событие одно, о неудаче, а не ещё и о потере', async () => {
    const { live, id, seen } = await restartMidJob(() => Promise.reject(new Error('отказ сервера')))

    await reaches(database, id, 'failed')
    await (await live.get()).drain(LOST)
    expect(seen.runs).toBe(1)
    expect(logs.of('error')).toMatchObject([
      { message: 'mail.send: попытки исчерпаны, задача провалена', jobId: id, reason: 'отказ сервера' },
    ])
  })

  it('пропал, когда о неудаче уже сообщили, а копию ещё не удалили: второго события нет', async () => {
    const live = await podBehindGate(() => Promise.reject(new Error('отказ сервера')), { deadlineMs: 20_000 })
    const boss = await live.get()
    const { promise: lost, resolve: lose } = Promise.withResolvers<void>()
    spyOn(boss, 'deleteJob').mockImplementationOnce(async () => {
      await gate.down()
      lose()
      throw new Error('соединение оборвано')
    })
    await reaches(database, await live.send('mail.send', {}), 'failed')
    const reading = boss.drain(LOST).catch(() => undefined)
    await lost
    await Bun.sleep(RESTART_MS)
    await gate.up()
    await reading

    await until('копия прочитана', async () => {
      const [copy] = await client<Array<{ state: string }>>`select state from pgboss.job where name = ${LOST}`
      return copy === undefined || copy.state === 'completed' ? true : undefined
    })
    expect(logs.of('error').filter(({ jobId }) => jobId !== undefined)).toHaveLength(1)
  })

  it('пулер не вернулся, обработчик отказал: событие одно, о потере', async () => {
    const { handler: held, seen, release } = heldHandler()
    const cutOff = await podBehindGate(async () => {
      await held()
      throw new Error('отказ сервера')
    })
    const id = await cutOff.send('mail.send', {})
    await until('обработчик', async () => (seen.running === 1 ? true : undefined))

    await gate.down()
    release()
    await Bun.sleep(DEADLINE_MS * 4)
    await client`update pgboss.job set started_on = started_on - interval '1 hour' where id = ${id}`
    const healthy = await healthyPod(succeed, true).get()
    await healthy.supervise()
    await healthy.drain(LOST)

    expect(logs.of('error').filter(({ jobId }) => jobId === id)).toMatchObject([
      { message: 'mail.send: задача потеряна', reason: 'job timed out' },
    ])
  })
})

/* How long the shutdown phase took. */
async function took(phase: Promise<void>): Promise<number> {
  const startedAt = performance.now()
  await phase
  return performance.now() - startedAt
}

describe('выключение на онемевшей сети', () => {
  /* The handler has not finished by the time of the stop, and someone else sends a job before the close. With a
     query deadline shorter than the stop deadline, pg-boss tries to write the result after the stop as well. */
  it.each([
    ['silence', 60_000],
    ['blackout', 60_000],
    ['blackout', 500],
  ] as const)(
    '%s, срок запроса %i мс: каждая фаза укладывается в свой срок, Sentry молчит, новых соединений больше нет',
    async (outage, deadlineMs) => {
      const live = await podBehindGate(() => Promise.withResolvers<void>().promise, { deadlineMs })
      await reaches(database, await live.send('mail.send', {}), 'active')

      gate[outage]()
      /* All connections are already taken by unanswered queries. */
      await Bun.sleep(700)
      expect(await took(live.stop(3_000))).toBeLessThan(3_000)
      const sent = live.send('mail.send', {}).catch((error: unknown) => error)
      expect(await took(live.close(3_000))).toBeLessThan(3_000)

      await sent
      const accepted = gate.accepted()
      await Bun.sleep(1_000)
      expect(gate.connections()).toBe(0)
      expect(gate.accepted()).toBe(accepted)
      expect(logs.of('error')).toEqual([])
    },
  )

  it('сеть умерла между фазами: закрытие не ждёт ответа дольше срока, а отправителю — отказ, а не молчание', async () => {
    const live = await podBehindGate(succeed, { deadlineMs: 60_000 })
    await live.send('mail.send', {})
    await live.stop(3_000)
    gate.silence()

    const sent = live.send('mail.send', {}).catch((error: unknown) => error)
    expect(await took(live.close(3_000))).toBeLessThan(3_000)

    expect(await sent).toMatchObject({ code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
    /* Completed sends are not counted: otherwise the count would grow with each one for as long as the pod lives. */
    expect(logs.of('info')).toContainEqual({
      message: 'шина не закрылась в срок, соединения оборваны',
      limitMs: 2_000,
      sending: 1,
    })
    await until('ворота видят закрытие', async () => (gate.connections() === 0 ? true : undefined))
  })
})
