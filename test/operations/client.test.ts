import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { ofetch } from 'ofetch'

import { type OperationHeaders, useOperation } from '../../src/operations/client.ts'

/* Ошибки настоящие: их бросает ofetch по ответам настоящего сервера и по закрытому порту. */

let server: Bun.Server<undefined>
let closedPort: string

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    routes: {
      '/ok': () => Response.json({ done: true }),
      '/refused': () => Response.json({ statusCode: 409, message: 'Занято' }, { status: 409 }),
      '/failed': () => Response.json({ statusCode: 500, message: 'Server Error' }, { status: 500 }),
      '/own-502': () => Response.json({ statusCode: 502, message: 'Банк не принял платёж' }, { status: 502 }),
      '/gateway': () =>
        new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
      '/same-key': () =>
        Response.json(
          { statusCode: 500, message: 'Server Error' },
          { status: 500, headers: { 'x-operation-retry': 'same-key' } },
        ),
      '/running': () =>
        Response.json(
          { statusCode: 409, message: 'Это действие ещё выполняется', data: { code: 'OPERATION_RUNNING' } },
          { status: 409 },
        ),
    },
  })
  const closed = Bun.serve({ port: 0, fetch: () => new Response() })
  closedPort = closed.url.href
  await closed.stop(true)
})
afterAll(() => server.stop(true))

/** Ключи, с которыми действие ушло бы на сервер. */
function recorder() {
  const { run, isRunning } = useOperation()
  const keys: string[] = []
  const call = (input: unknown, path: string) =>
    run(input, (headers: OperationHeaders) => {
      keys.push(headers['idempotency-key'])
      const url = path === '/down' ? closedPort : new URL(path, server.url).href
      return ofetch(url, { method: 'POST', headers, retry: 0 })
    }).catch(() => 'отказ')
  return { call, keys, run, isRunning }
}

describe('ключ', () => {
  test.each([
    ['обрыв', '/down'],
    ['заглушка шлюза', '/gateway'],
    ['первая попытка ещё выполняется', '/running'],
    ['сбой, после которого сервер просит тот же ключ', '/same-key'],
  ])('%s: исход неизвестен, повтор того же действия идёт с тем же ключом', async (_name, path) => {
    const { call, keys } = recorder()
    await call({ sum: 10 }, path)
    await call({ sum: 10 }, '/ok')
    await call({ sum: 10 }, '/ok')
    expect(keys[1]).toBe(keys[0])
    /* Удача — тоже ответ: дальше уже другое действие. */
    expect(keys[2]).not.toBe(keys[1])
  })

  test.each([
    ['отказ', '/refused'],
    ['500', '/failed'],
    ['свой 502 с причиной', '/own-502'],
  ])('%s: сервер ответил, следующий раз — новый ключ', async (_name, path) => {
    const { call, keys } = recorder()
    await call({ sum: 10 }, path)
    await call({ sum: 10 }, '/ok')
    expect(keys[1]).not.toBe(keys[0])
  })

  test('изменённый `input` после обрыва — новый ключ, прежний `input` держит свой', async () => {
    const { call, keys } = recorder()
    await call({ id: 1 }, '/down')
    await call({ id: 2 }, '/down')
    await call({ id: 1 }, '/ok')
    expect(keys[1]).not.toBe(keys[0])
    expect(keys[2]).toBe(keys[0])
  })

  test('ключ — 32 знака из `getRandomValues`, не `randomUUID`', async () => {
    const { call, keys } = recorder()
    await call(1, '/ok')
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/u)
  })
})

function throwsAtOnce(): never {
  throw new Error('сразу')
}

describe('повторный вызов во время первого', () => {
  test('с тем же `input` присоединяется к идущему, с другим — идёт сам', async () => {
    const { run, isRunning } = useOperation()
    const sent: string[] = []
    const gates = [Promise.withResolvers<string>(), Promise.withResolvers<string>()]
    const send = (headers: OperationHeaders) => {
      sent.push(headers['idempotency-key'])
      return gates[sent.length - 1]!.promise
    }
    const first = run({ id: 1 }, send)
    const double = run({ id: 1 }, send)
    const other = run({ id: 2 }, send)
    expect(sent).toHaveLength(2)
    expect(sent[1]).not.toBe(sent[0])
    expect(isRunning.value).toBe(true)

    gates[0]!.resolve('первый')
    expect(await Promise.all([first, double])).toEqual(['первый', 'первый'])
    expect(isRunning.value).toBe(true)
    gates[1]!.resolve('второй')
    expect(await other).toBe('второй')
    expect(isRunning.value).toBe(false)
  })

  test('брошенное сразу — отказ, а не вечно идущее действие', async () => {
    const { run, isRunning } = useOperation()
    await expect(run(1, throwsAtOnce)).rejects.toThrow('сразу')
    expect(isRunning.value).toBe(false)
    expect(await run(1, async () => 'снова')).toBe('снова')
  })
})
