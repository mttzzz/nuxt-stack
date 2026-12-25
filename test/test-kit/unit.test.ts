import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'

import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { removeFixture } from '../sentry/helpers/app.ts'
import { installProject, run } from './project.ts'

/* The consumer project's real `bun test` in a separate process: preload, its hooks and exit codes are the same as in the project. */

setDefaultTimeout(60_000)

let dir: string
let database: TestDatabase

beforeAll(async () => {
  ;[dir, database] = await Promise.all([installProject('unit', ['postgres']), openTestDatabase(94)])
})

afterAll(async () => {
  await database.client.end()
  await removeFixture(dir)
})

const units = (files: string[], env: Record<string, string | undefined> = {}, flags: string[] = []) =>
  run(dir, ['bun', 'test', '--preload', './preload.ts', ...flags, ...files.map((file) => `./${file}.unit.ts`)], {
    POSTGRES_URL: database.url,
    FIXTURE_DATABASE_URL: database.url,
    ...env,
  })

describe('юниты не ходят в сеть', () => {
  test('проглоченный отказ роняет тест и называет адрес и тест', async () => {
    const result = await units(['network'])
    for (const [name, address] of [
      ['fetch наружу', 'POST https://api.example.com/v1?q=1'],
      ['TCP наружу', 'TCP 10.255.255.1:6379'],
      ['TLS наружу', 'TCP smtp.example.com:465'],
      ['node:http наружу', 'TCP hooks.example.com:80'],
      ['WebSocket наружу', 'WebSocket wss://live.example.com/socket'],
      ['Bun.connect наружу', 'TCP 192.0.2.1:25'],
    ]) {
      const message = `Юнит-тест пошёл в сеть: ${address} (тест «${name}», network.unit.ts)`
      /* The rejection reached the caller… */
      expect(result.output).toContain(`caught: Error: ${message}`)
      /* …and still failed the test that swallowed it. */
      expect(result.output).toContain(`(fail) ${name}`)
    }
    expect(result).toMatchObject({ code: 1, passed: 1, failed: 6 })
  })

  test('отказ после тестов файла не теряется', async () => {
    const result = await units(['late'])
    expect(result.output).toContain('GET https://late.example.com/ (late.unit.ts)')
    expect(result.code).toBe(1)
  })

  test('loopback открыт, а тесты со своим fetch работают как прежде', async () => {
    const result = await units(['loopback', 'own-fetch'])
    expect(result).toMatchObject({ code: 0, passed: 6, failed: 0 })
  })
})

describe('база только тому, кто её просит', () => {
  test('Bun.SQL: чужое закрыто и адрес из окружения не берётся', async () => {
    const result = await units(['sql'], { DATABASE_URL: database.url })
    const { hostname, port } = new URL(database.url)
    expect(result.output).toContain(`TCP ${hostname}:${port || '5432'} (тест «Bun.SQL к настоящей базе без просьбы»`)
    expect(result.output).toContain('TCP db.example.com:6432 (тест «Bun.SQL к чужому серверу»')
    expect(result).toMatchObject({ code: 1, passed: 2, failed: 2 })
  })

  test('allowDatabase отдаёт адрес окружения, а POSTGRES_URL модулей ведёт в никуда', async () => {
    const result = await units(['database'])
    expect(result.output).toContain(`database: ${new URL(database.url).pathname.slice(1)}`)
    expect(result).toMatchObject({ code: 0, passed: 3 })
  })

  test.each([[[]], [['--isolate']]])('разрешение одного файла не достаётся соседнему %p', async (flags) => {
    const result = await units(['database', 'unasked'], {}, flags)
    expect(result.output).toContain('(тест «база без просьбы», unasked.unit.ts). Это база тестов, а файл её не просил')
    expect(result).toMatchObject({ code: 1, passed: 3, failed: 1 })
  })

  test('файл просит базу, а её нет — ошибка, а не пропуск', async () => {
    const result = await units(['skipping'], { POSTGRES_URL: undefined })
    expect(result.output).toContain('skipping.unit.ts просит базу, а POSTGRES_URL не задан')
    expect(result).toMatchObject({ passed: 0, skipped: 0 })
    expect(result.code).toBe(1)
    expect(await units(['skipping'])).toMatchObject({ code: 0, passed: 1 })
  })

  test('за пулером прямой адрес базы открыт только файлу, который его назвал', async () => {
    const { hostname, port } = new URL(database.url)
    const direct = `${hostname}:${port || '5432'}`
    const pooler = createServer((socket) => {
      const upstream = connect(Number(port || 5432), hostname)
      socket.pipe(upstream).pipe(socket)
      for (const side of [socket, upstream]) side.on('error', () => {})
    }).listen(0, '127.0.0.1')
    try {
      await once(pooler, 'listening')
      const bound = pooler.address()
      if (bound === null || typeof bound === 'string') throw new Error('пулер без порта')
      const url = new URL(database.url)
      url.host = `127.0.0.1:${String(bound.port)}`
      const env = { POSTGRES_URL: url.href, FIXTURE_DIRECT_HOST: direct }
      expect(await units(['direct'], env)).toMatchObject({ code: 0, passed: 1 })

      const neighbour = await units(['direct', 'unasked'], env)
      expect(neighbour.output).toContain(`TCP ${direct} (тест «база без просьбы», unasked.unit.ts)`)
      expect(neighbour).toMatchObject({ code: 1, passed: 1, failed: 1 })

      const garbage = await units(['direct'], { ...env, FIXTURE_DIRECT_HOST: database.url })
      expect(garbage.output).toContain('direct — «хост:порт»')
      expect(garbage).toMatchObject({ code: 1, passed: 0 })
    } finally {
      pooler.close()
    }
  })

  test('не тестовую базу не отдаёт и пароля не печатает', async () => {
    const result = await units(['database'], { POSTGRES_URL: 'postgres://app:hunter2@db.example.com:5432/my_app' })
    expect(result.output).toContain('POSTGRES_URL — база «my_app» на db.example.com')
    expect(result.output).not.toContain('hunter2')
    expect(result).toMatchObject({ code: 1, passed: 0 })
  })
})
