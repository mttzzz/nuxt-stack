import { afterEach, describe, expect, test } from 'bun:test'

import { createPostgresClient, devSingleton, isTransientPgError } from '../../src/postgres/index.ts'

/* The lane's real Postgres (`POSTGRES_URL`): which settings got through shows only in the behavior of the server and the pool. */

const open: { end: () => Promise<unknown> }[] = []
const environment = { ...process.env }

function connect(options: Omit<Parameters<typeof createPostgresClient>[0], 'applicationName'> = {}) {
  const client = createPostgresClient({ applicationName: 'nuxt-stack-test', max: 1, ...options })
  open.push(client)
  return client
}

afterEach(async () => {
  process.env.NODE_ENV = environment.NODE_ENV
  process.env.POSTGRES_URL = environment.POSTGRES_URL
  await Promise.all(open.splice(0).map((client) => client.end()))
})

describe('createPostgresClient', () => {
  test('адрес берёт из POSTGRES_URL, сервер видит имя приложения, именованных prepared statements не остаётся', async () => {
    const client = connect()

    const [row] = await client`select ${1}::int as one, current_setting('application_name') as name`
    const [prepared] = await client`select count(*)::int as count from pg_prepared_statements`

    expect(row).toEqual({ one: 1, name: 'nuxt-stack-test' })
    /* PgBouncer in transaction mode: a leftover statement would go to another client. */
    expect(prepared).toEqual({ count: 0 })
  })

  test('запрос дольше срока отменяется, а пул работает дальше', async () => {
    const client = connect({ queryTimeoutSeconds: 0.3 })

    await expect(client`select pg_sleep(20)`.execute()).rejects.toMatchObject({ code: 'QUERY_TIMEOUT' })

    expect([...(await client`select 1 as one`)]).toEqual([{ one: 1 }])
  })

  test('сколько бы пулер ни отказывал, до следующей попытки не больше двух секунд', () => {
    const { backoff } = connect().options
    if (typeof backoff !== 'function') throw new TypeError('backoff не доехал до драйвера')

    for (const attempt of [1, 5, 10, 100]) expect(backoff(attempt)).toBeLessThanOrEqual(2)
  })

  test('парсеры типов проекта действуют', async () => {
    const client = connect({
      types: { bigint: { to: 20, from: [20], parse: Number, serialize: String } },
    })

    expect([...(await client`select count(*) as count from (values (1), (2)) as rows`)]).toEqual([{ count: 2 }])
  })

  test('адреса нет — ошибка называет переменную', () => {
    delete process.env.POSTGRES_URL

    expect(() => createPostgresClient({ applicationName: 'app' })).toThrow('POSTGRES_URL')
  })

  test('сервер не слушает: ошибка — обрыв, который проходит сам', async () => {
    const client = connect({ url: 'postgres://nobody@127.0.0.1:1/none', queryTimeoutSeconds: 5 })

    const error = await client`select 1`.then(
      () => undefined,
      (failure: unknown) => failure,
    )

    expect(isTransientPgError(error)).toBe(true)
  })
})

const createPool = (): object => ({})

describe('devSingleton', () => {
  test('в dev новая копия модуля берёт тот же экземпляр, в проде — создаёт свой', () => {
    process.env.NODE_ENV = 'development'
    expect(devSingleton('one', createPool)).toBe(devSingleton('one', createPool))
    expect(devSingleton('two', createPool)).not.toBe(devSingleton('one', createPool))

    process.env.NODE_ENV = 'production'
    expect(devSingleton('one', createPool)).not.toBe(devSingleton('one', createPool))
  })
})
