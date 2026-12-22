import { afterAll, afterEach, beforeEach, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test'
import { join } from 'node:path'

import { createBus } from '../../src/jobs/bus.ts'
import { openBusPool } from '../../src/jobs/connection.ts'
import { openBusDatabase } from '../../src/jobs/database.ts'
import { ensureQueues, type JobHandler, type JobInfo } from '../../src/jobs/index.ts'
import { openTestDatabase, reaches, reinstallPgBossSchema, stateOf, type TestDatabase } from './database.ts'
import { captureLogs } from './logs.ts'
import { LOST, type PodQueue, QUEUES, startPod } from './pod.ts'
import { until } from './until.ts'

/* Что шина сообщает о проваленных задачах: настоящий Postgres, а убитый под — настоящий процесс. Запись `error` — это событие в Sentry:
   на потерю оно ровно одно, на обычную неудачу — тоже. */

setDefaultTimeout(40_000)

const database = await openTestDatabase(74)
const logs = captureLogs()

type Pod = ReturnType<typeof startPod>
const pods: Pod[] = []
function pod(handler: JobHandler<object>, { on = database, consumes = true } = {}): Pod {
  const started = startPod(on.url, handler, { consumes })
  pods.push(started)
  return started
}

beforeEach(async () => {
  await reinstallPgBossSchema(database)
  logs.clear()
})
afterEach(() => Promise.all(pods.splice(0).map((started) => started.close(1_000))))
afterAll(() => database.client.end())

const succeed = async (): Promise<void> => {}
const fail = (): Promise<never> => Promise.reject(new Error('отказ сервера'))
/* Как `fetch` с этим сигналом: ждёт ответа, пока попытку не прервут, и отказывает. */
async function waitUntilAborted(_body: object, { signal }: JobInfo): Promise<void> {
  const { promise, reject } = Promise.withResolvers<void>()
  signal.addEventListener('abort', () => reject(new Error('запрос прерван')))
  await promise
}

/* Очередь потерянных дочитана до конца: опроса раз в 15 секунд тест не ждёт. */
async function readLost(reader: Pod): Promise<void> {
  await logs.attached([LOST])
  await (await reader.get()).drain(LOST)
}

/* Под берёт задачу, и его убивают: ни отказа, ни остановки шины. Отдаёт id задачи. */
async function killMidJob(queue: PodQueue, on: TestDatabase = database): Promise<string | null> {
  const doomed = Bun.spawn([process.execPath, join(import.meta.dirname, 'doomed-pod.ts'), on.url], {
    stdout: 'ignore',
    stderr: 'inherit',
  })
  try {
    const id = await pod(fail, { on, consumes: false }).send(queue, {})
    await reaches(on, id, 'active')
    return id
  } finally {
    doomed.kill('SIGKILL')
    await doomed.exited
  }
}

/* Час прошёл: срок и отметка задачи — в прошлом. */
const anHourLater = (id: string | null, { client }: TestDatabase = database) => client`
  update pgboss.job set started_on = started_on - interval '1 hour', heartbeat_on = heartbeat_on - interval '1 hour'
  where id = ${id}`

const loss = (queue: PodQueue, jobId: string | null, attempts: number, reason: string) => ({
  message: `${queue}: задача потеряна`,
  jobId,
  attempts,
  reason,
})

describe('потеря — ровно одно событие', () => {
  /* Обработчик, прерванный по сроку, отказывает и сам: его строка второго события не даёт. */
  it.each([
    ['mail.short', 2],
    ['tick.short', 1],
  ] as const)('%s: обработчик не уложился в срок, попыток %i, под жив', async (queue, attempts) => {
    const live = pod(waitUntilAborted)

    const id = await live.send(queue, {})
    await reaches(database, id, 'failed')
    await readLost(live)

    expect(logs.of('error')).toEqual([loss(queue, id, attempts, 'handler execution exceeded 1s')])
  })

  it('остановка не дождалась обработчика: сообщает следующий под', async () => {
    const stopped = pod(waitUntilAborted)
    const id = await stopped.send('mail.send', {})
    await reaches(database, id, 'active')

    await stopped.stop(1_000)
    expect(await stateOf(database, id)).toBe('failed')
    expect(logs.of('error')).toEqual([])
    logs.clear()
    await readLost(pod(succeed))

    expect(logs.of('error')).toEqual([loss('mail.send', id, 1, 'pg-boss shut down while active')])
  })

  it('под убит, пропала отметка', async () => {
    const id = await killMidJob('mail.pulse')
    await database.client`update pgboss.job set heartbeat_on = heartbeat_on - interval '10 seconds' where id = ${id}`

    const next = pod(succeed)
    await (await next.get()).supervise()
    await readLost(next)

    expect(logs.of('error')).toEqual([loss('mail.pulse', id, 1, 'job heartbeat timeout')])
  })

  /* Проход надзора — раз в 15 секунд, и здесь он свой, а не вызванный тестом: иначе не видно, что под его вообще ведёт. */
  it('под убит, вышел срок: задачу снимает надзор живого пода, а процесс, который задач не берёт, надзора не ведёт', async () => {
    const other = await openTestDatabase(78)
    try {
      await reinstallPgBossSchema(other)
      const [lost, untouched] = await Promise.all([killMidJob('mail.send'), killMidJob('mail.send', other)])
      await Promise.all([anHourLater(lost), anHourLater(untouched, other)])

      /* Его проход, будь он, начался бы раньше. */
      const sender = pod(succeed, { on: other, consumes: false })
      await sender.get()
      const next = pod(succeed)
      await reaches(database, lost, 'failed')
      await readLost(next)

      expect(logs.of('error')).toEqual([loss('mail.send', lost, 1, 'job timed out')])
      expect(await stateOf(other, untouched)).toBe('active')
      expect([...(await other.client`select name from pgboss.queue where monitor_claim_on is not null`)]).toEqual([])
    } finally {
      await Promise.all(pods.splice(0).map((started) => started.close(1_000)))
      await other.client.end()
    }
  })
})

it('итог незнакомого вида — тоже событие, а не тишина', async () => {
  const live = pod(waitUntilAborted)
  const id = await live.send('mail.send', {})
  await reaches(database, id, 'active')

  await (await live.get()).fail('mail.send', id ?? '')
  await readLost(live)

  expect(logs.of('error')).toEqual([loss('mail.send', id, 1, 'null')])
})

const failure = (jobId: string | null, reason: string) => ({
  message: 'mail.send: попытки исчерпаны, задача провалена',
  jobId,
  attempts: 1,
  reason,
})

describe('проваленная задача — ровно одно событие', () => {
  it.each([
    ['обработчик отказал', {}, 'mail.send: попытки исчерпаны, задача провалена'],
    ['тело не по схеме', [], 'mail.send: тело задачи не по схеме, задача провалена без повторов'],
  ])('%s', async (_name, body, message) => {
    const live = pod(fail)

    const id = await live.send('mail.send', body)
    await reaches(database, id, 'failed')
    await readLost(live)

    expect(logs.of('error')).toMatchObject([{ message, jobId: id }])
  })

  it('копию не удалось удалить: второй раз о ней не сообщают', async () => {
    const live = pod(fail)
    const boss = await live.get()
    spyOn(boss, 'deleteJob').mockRejectedValue(new Error('отказ базы'))

    const id = await live.send('mail.send', {})
    await reaches(database, id, 'failed')
    await readLost(live)
    await database.client`update pgboss.job set start_after = now() where name = ${LOST}`
    await boss.drain(LOST)

    expect(logs.of('error')).toEqual([failure(id, 'отказ сервера')])
  })

  it('задача поставлена раньше, чем у очереди появились копии: сообщает сам потребитель', async () => {
    const id = await pod(fail, { consumes: false }).send('mail.send', {})
    await database.client`update pgboss.job set dead_letter = null where id = ${id}`

    const live = pod(fail)
    await reaches(database, id, 'failed')
    await readLost(live)

    expect(logs.of('error')).toEqual([failure(id, 'отказ сервера')])
  })

  /* `jsonb` не принимает ни нулевого знака, ни половины суррогатной пары. */
  it('причина с нулевым знаком, а граница обрезки — посреди эмодзи: итог записан', async () => {
    const live = pod(() => Promise.reject(new Error(`\0${'ж'.repeat(498)}🎄 хвост`)))

    const id = await live.send('mail.send', {})
    await reaches(database, id, 'failed')
    await readLost(live)

    expect(logs.of('error')).toEqual([failure(id, 'ж'.repeat(498))])
  })
})

describe('событие не нужно', () => {
  it('о задаче сообщил под на 1.3.0: посреди выкатки его копию читает новый', async () => {
    const live = pod(waitUntilAborted)
    const id = await live.send('mail.send', {})
    await reaches(database, id, 'active')

    await (await live.get()).fail('mail.send', id ?? '', { reason: 'отказ сервера' })
    await readLost(live)

    expect(logs.of('error')).toEqual([])
  })

  it('тик, который не дождалась остановка: следующий придёт сам', async () => {
    const stopped = pod(waitUntilAborted)
    const id = await stopped.send('tick.check', {})
    await reaches(database, id, 'active')

    await stopped.stop(1_000)
    logs.clear()
    await readLost(pod(succeed))

    expect(logs.of('error')).toEqual([])
    expect(logs.of('info')).toContainEqual(loss('tick.check', id, 1, 'pg-boss shut down while active'))
  })

  /* Обновляется отметка раз в половину срока. Не дойди её ответ от драйвера, под сам прервал бы каждую задачу длиннее. */
  it('воркер жив: отметку обновляет сам и задачу не прерывает', async () => {
    const release = Promise.withResolvers<void>()
    const signals: AbortSignal[] = []
    const live = pod(async (_body, { signal }) => {
      signals.push(signal)
      await release.promise
    })
    const id = await live.send('mail.pulse', {})
    await until('обновление отметки', async () => {
      const [row] = await database.client<Array<{ refreshed: boolean }>>`
        select heartbeat_on > started_on + interval '1 second' as refreshed from pgboss.job where id = ${id}`
      return row?.refreshed === true ? true : undefined
    })
    await Bun.sleep(200)

    expect(signals.map(({ aborted }) => aborted)).toEqual([false])
    release.resolve()
    await reaches(database, id, 'completed')
  })

  /* Обе очереди стоят на готовых политиках: без отметки в них задача мёртвого пода держала бы очередь до конца бюджета. */
  it('ротация убитого пода: снята по отметке и ждёт повтора', async () => {
    const id = await killMidJob('assets.gc')
    await database.client`update pgboss.job set heartbeat_on = heartbeat_on - interval '3 minutes' where id = ${id}`

    const next = pod(succeed)
    await (await next.get()).supervise()
    await readLost(next)

    expect(await stateOf(database, id)).toBe('retry')
    expect(logs.of('error')).toEqual([])
  })

  it('тик убитого пода: снят по отметке, и очередь принимает следующий', async () => {
    const id = await killMidJob('tick.check')
    await database.client`update pgboss.job set heartbeat_on = heartbeat_on - interval '3 minutes' where id = ${id}`

    const next = pod(succeed)
    expect(await next.send('tick.check', {})).toBeNull()
    await (await next.get()).supervise()
    await readLost(next)

    expect(logs.of('error')).toEqual([])
    expect(logs.of('info')).toContainEqual(loss('tick.check', id, 1, 'job heartbeat timeout'))
    expect(await next.send('tick.check', {})).not.toBeNull()
  })
})

/* Хранится ли каждая копия недолго; ноль в `deletion_seconds` — «вечно». */
const copies = async (): Promise<object[]> => [
  ...(await database.client<object[]>`
    select keep_until <= created_on + interval '1 day' and deletion_seconds between 1 and 3600 as short
    from pgboss.job where name = ${LOST}`),
]

describe('копия', () => {
  it('в ней тело задачи, поэтому непрочитанная живёт не дольше суток, а прочитанная удалена сразу', async () => {
    const stopped = pod(waitUntilAborted)
    await reaches(database, await stopped.send('mail.send', { code: '123456' }), 'active')
    await stopped.stop(1_000)
    expect(await copies()).toEqual([{ short: true }])

    logs.clear()
    await readLost(pod(succeed))

    expect(await copies()).toEqual([])
  })

  it('очередь, заведённая до появления потерянных, получает их на следующем старте', async () => {
    const db = openBusDatabase(() => openBusPool(database.url, 'old'))
    const old = createBus({ db, supervise: false, schedule: false })
    await old.start()
    await ensureQueues(old, QUEUES)
    await old.stop({ graceful: false, close: true, timeout: 1_000 })
    await db.close(5)

    const live = pod(waitUntilAborted)
    const id = await live.send('tick.short', {})
    await reaches(database, id, 'failed')
    await readLost(live)

    expect(logs.of('error')).toMatchObject([{ message: 'tick.short: задача потеряна', jobId: id }])
  })
})
