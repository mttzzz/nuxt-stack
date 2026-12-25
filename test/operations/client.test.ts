import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ofetch } from 'ofetch'

import { type OperationOptions, type OperationRequestOptions, useOperation } from '../../src/operations/client.ts'

/* The errors are real: ofetch throws them on a real server's responses and on a closed port. */

let server: Bun.Server<undefined>
let closedPort: string

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    routes: {
      '/ok': () => Response.json({ done: true }),
      '/refused': () =>
        Response.json(
          { statusCode: 409, message: 'Занято' },
          { status: 409, headers: { 'x-operation-outcome': 'final' } },
        ),
      '/failed': () => Response.json({ statusCode: 500, message: 'Server Error' }, { status: 500 }),
      '/session': () =>
        Response.json(
          { statusCode: 503, message: 'Сессию не прочитать', data: { code: 'SESSION_UNAVAILABLE' } },
          { status: 503 },
        ),
      '/unauthorized': () => Response.json({ statusCode: 401, message: 'Требуется авторизация' }, { status: 401 }),
      '/limited': () => Response.json({ statusCode: 429, message: 'Слишком часто' }, { status: 429 }),
      '/gateway': () =>
        new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
      '/echo': async (request) =>
        Response.json({
          method: request.method,
          search: new URL(request.url).search,
          body: await request.json(),
          authorization: request.headers.get('authorization'),
          key: request.headers.get('idempotency-key'),
        }),
    },
  })
  const closed = Bun.serve({ port: 0, fetch: () => new Response() })
  closedPort = closed.url.href
  await closed.stop(true)
  /* Nuxt puts its `$fetch` into `globalThis`. */
  Reflect.set(globalThis, '$fetch', ofetch.create({ retry: 0 }))
})
afterAll(async () => {
  Reflect.deleteProperty(globalThis, '$fetch')
  await server.stop(true)
})

const keyOf = ({ headers }: OperationRequestOptions): string => headers['idempotency-key']!

/** One action whose outcome is set by the call: the keys it would have gone to the server with. */
function recorder() {
  const { run, isRunning } = useOperation()
  const keys: string[] = []
  const call = (body: unknown, outcome: string) =>
    run('/api/act', { body }, (_url, options) => {
      keys.push(keyOf(options))
      const url = outcome === '/down' ? closedPort : new URL(outcome, server.url).href
      return ofetch(url, { method: 'POST', headers: options.headers, retry: 0 })
    }).catch(() => 'отказ')
  return { call, keys, run, isRunning }
}

/** A transport that remembers the key and breaks off. */
function lost(keys: string[]) {
  return (_url: string, options: OperationRequestOptions) => {
    keys.push(keyOf(options))
    return Promise.reject(new TypeError('Failed to fetch'))
  }
}

const ignore = () => undefined

const marked = new Response(null, { status: 409, headers: { 'x-operation-outcome': 'final' } })

/** A transport whose responses the test itself returns, one per send. */
function held() {
  const answers = Array.from({ length: 3 }, () => Promise.withResolvers<string>())
  const sent: string[] = []
  const send = (_url: string, options: OperationRequestOptions) => {
    sent.push(keyOf(options))
    return answers[sent.length - 1]?.promise ?? Promise.resolve('потом')
  }
  return { answers, sent, send }
}

describe('ключ', () => {
  test.each([
    ['обрыв', '/down'],
    ['заглушка шлюза', '/gateway'],
    ['503 «сессию не прочитать» до `runOnce`', '/session'],
    ['401', '/unauthorized'],
    ['429', '/limited'],
    ['500 без пометки', '/failed'],
  ])('%s: повтор того же действия идёт с тем же ключом', async (name, outcome) => {
    const { call, keys } = recorder()
    await call({ name }, outcome)
    await call({ name }, '/ok')
    await call({ name }, '/ok')
    expect(keys[1]).toBe(keys[0])
    /* After a success the same thing is already another action. */
    expect(keys[2]).not.toBe(keys[1])
  })

  test('отказ, помеченный исходом ключа, — следующий раз новый ключ', async () => {
    const { call, keys } = recorder()
    await call({ name: 'исход' }, '/refused')
    await call({ name: 'исход' }, '/ok')
    expect(keys[1]).not.toBe(keys[0])
  })

  test('изменённое тело после обрыва — новый ключ, прежнее держит свой', async () => {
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

describe('действие', () => {
  test('два id, одно тело, одно место вызова — два запроса с двумя ключами', async () => {
    const { run } = useOperation()
    const { answers, sent, send } = held()
    const urls: string[] = []
    const approve = (id: number) =>
      run(`/api/orders/${id}/approve`, { body: { note: 'ок' } }, (url, options) => {
        urls.push(url)
        return send(url, options)
      })
    const both = [approve(1), approve(2)]
    expect(urls).toEqual(['/api/orders/1/approve', '/api/orders/2/approve'])
    expect(sent[1]).not.toBe(sent[0])
    answers[0]!.resolve('первый')
    answers[1]!.resolve('второй')
    expect(await Promise.all(both)).toEqual(['первый', 'второй'])
  })

  test.each<[string, [string, OperationOptions], [string, OperationOptions]]>([
    ['одобрить и отклонить один заказ', ['/api/orders/1/approve', {}], ['/api/orders/1/reject', {}]],
    ['другой метод', ['/api/orders/2', { method: 'PUT' }], ['/api/orders/2', { method: 'DELETE' }]],
    ['другой query', ['/api/orders/3', { query: { draft: 1 } }], ['/api/orders/3', { query: { draft: 2 } }]],
  ])('%s: ключи разные, и удача одного не отнимает ключ у другого', async (_name, first, second) => {
    const { run } = useOperation()
    const [lostKeys, done]: [string[], string[]] = [[], []]
    const succeed = async (_url: string, options: OperationRequestOptions) => done.push(keyOf(options))
    await run(...first, lost(lostKeys)).catch(ignore)
    await run(...second, succeed)
    await run(...first, lost(lostKeys)).catch(ignore)
    expect(done[0]).not.toBe(lostKeys[0])
    expect(lostKeys[1]).toBe(lostKeys[0])
  })

  test('заголовки и регистр метода действие не меняют: после обрыва с новым токеном ключ прежний', async () => {
    const { run } = useOperation()
    const keys: string[] = []
    await run('/api/pay', { headers: { authorization: 'Bearer old' } }, lost(keys)).catch(ignore)
    await run('/api/pay', { method: 'post', headers: { authorization: 'Bearer new' } }, lost(keys)).catch(ignore)
    expect(keys).toEqual([keys[0]!, keys[0]!])
  })

  test('без транспорта — `$fetch` приложения: метод, query, тело и свои заголовки на месте, ключ добавлен', async () => {
    const { run } = useOperation()
    const echo = new URL('/echo', server.url).href
    const headers = new Headers({ authorization: 'Bearer t' })
    expect(await run(echo, { method: 'put', query: { a: 1 }, body: { x: 1 }, headers })).toEqual({
      method: 'PUT',
      search: '?a=1',
      body: { x: 1 },
      authorization: 'Bearer t',
      key: expect.stringMatching(/^[0-9a-f]{32}$/u),
    })
    expect(await run<{ method: string }>(echo, { body: 1 })).toMatchObject({ method: 'POST' })
  })

  test('своему транспорту — тот же адрес и опции с ключом в обычном объекте заголовков', async () => {
    const { run } = useOperation()
    const got: unknown[] = []
    await run('/api/files', { body: 'b', headers: [['X-Trace', '1']] }, async (url, options) => got.push(url, options))
    expect(got).toEqual([
      '/api/files',
      { method: 'POST', body: 'b', headers: { 'x-trace': '1', 'idempotency-key': expect.any(String) } },
    ])
  })
})

describe('вкладка', () => {
  afterEach(() => {
    setSystemTime()
  })

  test('повтор через минуты — прежний ключ, такое же действие позже десяти минут — новый', async () => {
    const start = Date.now()
    const keys: string[] = []
    const say = () => useOperation().run('/api/chat', { body: 'ок' }, lost(keys)).catch(ignore)
    await say()
    setSystemTime(start + 9 * 60_000)
    await say()
    /* The lifetime counts from the last attempt, not from the first. */
    setSystemTime(start + 18 * 60_000)
    await say()
    setSystemTime(start + 29 * 60_000)
    await say()
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).toBe(keys[0])
    expect(keys[3]).not.toBe(keys[0])
  })

  test('загрузка идёт дольше десяти минут — форма, открытая заново, берёт её ключ', async () => {
    const start = Date.now()
    const { answers, sent, send } = held()
    const first = useOperation().run('/api/long', {}, send)
    setSystemTime(start + 20 * 60_000)
    const second = useOperation().run('/api/long', {}, send)
    expect(sent[1]).toBe(sent[0])
    for (const answer of answers) answer.resolve('ответ')
    await Promise.all([first, second])
  })

  test('форму закрыли и открыли заново — то же действие идёт с прежним ключом', async () => {
    const first = recorder()
    await first.call({ form: 'заново' }, '/down')
    const second = recorder()
    await second.call({ form: 'заново' }, '/ok')
    expect(second.keys[0]).toBe(first.keys[0])
  })

  test('два компонента с одним действием — один ключ, пока первое ещё идёт', async () => {
    const { answers, sent, send } = held()
    const both = [
      useOperation().run('/api/shared', { body: 1 }, send),
      useOperation().run('/api/shared', { body: 1 }, (url, options) => send(url, options)),
    ]
    expect(sent[1]).toBe(sent[0])
    answers[0]!.resolve('ответ')
    answers[1]!.resolve('ответ')
    expect(await Promise.all(both)).toEqual(['ответ', 'ответ'])
  })

  test('удача одного экземпляра не отнимает ключ у неизвестного исхода другого с тем же действием', async () => {
    const { answers, sent, send } = held()
    const done = useOperation().run('/api/two', {}, send)
    const broken = useOperation().run('/api/two', {}, send).catch(ignore)
    answers[0]!.resolve('ответ')
    await done
    answers[1]!.reject(new TypeError('Failed to fetch'))
    await broken
    const again = useOperation().run('/api/two', {}, send)
    answers[2]!.resolve('потом')
    await again
    expect(sent[2]).toBe(sent[0])
  })

  test('запоздавший ответ прежнего ключа не забывает новый', async () => {
    const { answers, sent, send } = held()
    const refused = useOperation().run('/api/three', {}, send).catch(ignore)
    const late = useOperation().run('/api/three', {}, send)
    /* The first one was refused for good: the next one already goes with a new key. */
    answers[0]!.reject(Object.assign(new Error('409'), { response: marked }))
    await refused
    const third = useOperation().run('/api/three', {}, send)
    answers[1]!.resolve('ответ')
    await late
    const fourth = useOperation().run('/api/three', {}, send)
    expect(sent[2]).not.toBe(sent[0])
    expect(sent[3]).toBe(sent[2])
    answers[2]!.resolve('ответ')
    await Promise.all([third, fourth])
  })

  test('незакрытых действий помнится не больше ста: самое давнее забывается', async () => {
    const { run } = useOperation()
    const sent: string[] = []
    const send = lost(sent)
    for (let index = 0; index <= 100; index += 1) {
      await run('/api/bound', { body: index }, send).catch(ignore)
    }
    await run('/api/bound', { body: 100 }, send).catch(ignore)
    await run('/api/bound', { body: 0 }, send).catch(ignore)
    expect(sent[101]).toBe(sent[100])
    expect(sent[102]).not.toBe(sent[0])
  })

  test('на сервере ключи не общие: модуль там один на всех людей', async () => {
    const build = await Bun.build({
      entrypoints: [join(import.meta.dir, '../../src/operations/client.ts')],
      define: { 'import.meta.server': 'true' },
      target: 'bun',
    })
    const bundle = join(tmpdir(), `nuxt-stack-operations-ssr-${process.pid}.mjs`)
    await Bun.write(bundle, await build.outputs[0]!.text())
    try {
      /* Import by path: `import.meta.server` is substituted at build time, and the test runs that build itself. */
      const onServer: { useOperation: typeof useOperation } = await import(bundle)
      const sent: string[] = []
      const send = lost(sent)
      await onServer.useOperation().run('/api/ssr', {}, send).catch(ignore)
      await onServer.useOperation().run('/api/ssr', {}, send).catch(ignore)
      expect(sent[1]).not.toBe(sent[0])
    } finally {
      await rm(bundle, { force: true })
    }
  })
})

class Money {
  readonly #cents: number
  constructor(cents: number) {
    this.#cents = cents
  }
  get cents() {
    return this.#cents
  }
}

const BUILT_AT = Date.now()

/* Bodies whose content cannot be read or told apart through JSON. `n` is what two bodies actually differ by. */
const opaque: [string, (n: number) => OperationOptions][] = [
  /* The real `File.slice` is in browsers (`browser-kit.ts`): in Bun it returns a `File`, not a `Blob`. */
  ['кусок `Blob.slice`', (n) => ({ body: new Blob(['abc']).slice(n, n + 1) })],
  ['`Blob` внутри объекта', (n) => ({ body: { part: new Blob([String(n)]) } })],
  ['`ArrayBuffer`', (n) => ({ body: new Uint8Array([n]).buffer })],
  ['типизированный массив', (n) => ({ body: new Uint8Array([n]) })],
  ['поток', (n) => ({ body: new Blob([String(n)]).stream() })],
  ['`Map`', (n) => ({ body: new Map([['id', n]]) })],
  ['`Set`', (n) => ({ body: { ids: new Set([n]) } })],
  ['`Set` в `query`', (n) => ({ query: { ids: new Set([n]) } })],
  ['чужой класс', (n) => ({ body: new Money(n) })],
  ['`bigint`', (n) => ({ body: { amount: BigInt(n) } })],
  /* One time for both: without the rule about it such files are indistinguishable, and the check does not depend on the millisecond. */
  ['файл, собранный кодом', (n) => ({ body: new File([String(n)], 'part.bin', { lastModified: BUILT_AT }) })],
]

describe('тело, которое по содержимому не сравнить', () => {
  test.each(opaque)('%s: два разных разом — два запроса, и у каждого свой ответ', async (_name, make) => {
    const { run } = useOperation()
    const { answers, sent, send } = held()
    const both = [run('/api/parts', make(1), send), run('/api/parts', make(2), send)]
    expect(sent).toHaveLength(2)
    expect(sent[1]).not.toBe(sent[0])
    answers[0]!.resolve('первый')
    answers[1]!.resolve('второй')
    expect(await Promise.all(both)).toEqual(['первый', 'второй'])
  })

  test.each(opaque)('%s: с тем же объектом — один ключ и у двойного щелчка, и у повтора', async (_name, make) => {
    const { run } = useOperation()
    const { answers, sent, send } = held()
    const options = make(1)
    const double = [run('/api/same', options, send), run('/api/same', { ...options }, send)]
    expect(sent).toHaveLength(1)
    answers[0]!.reject(new TypeError('Failed to fetch'))
    await Promise.allSettled(double)

    const keys: string[] = []
    await useOperation()
      .run('/api/same', { ...options }, lost(keys))
      .catch(ignore)
    await run('/api/same', make(1), lost(keys)).catch(ignore)
    expect(keys[0]).toBe(sent[0])
    /* Another object, even with the same content, is another action. */
    expect(keys[1]).not.toBe(sent[0])
  })

  test('тот же объект на другой адрес — другое действие', async () => {
    const { run } = useOperation()
    const body = new Blob(['1'])
    const keys: string[] = []
    await run('/api/first', { body }, lost(keys)).catch(ignore)
    await run('/api/second', { body }, lost(keys)).catch(ignore)
    expect(keys[1]).not.toBe(keys[0])
  })

  test.each<[string, () => OperationOptions]>([
    ['обычный JSON', () => ({ body: { list: [1, 'a', true, null], nested: { at: new Date(0), none: undefined } } })],
    ['строка', () => ({ body: 'x' })],
    ['объект без прототипа', () => ({ body: Object.assign(Object.create(null), { a: 1 }) })],
    ['`URLSearchParams`', () => ({ body: new URLSearchParams('a=1') })],
    ['выбранный человеком файл', () => ({ body: { file: new File(['1'], 'a.txt', { lastModified: 1 }) } })],
  ])('%s сравнивается по содержимому: новый объект — то же действие', async (_name, make) => {
    const keys: string[] = []
    await useOperation().run('/api/readable', make(), lost(keys)).catch(ignore)
    await useOperation().run('/api/readable', make(), lost(keys)).catch(ignore)
    expect(keys[1]).toBe(keys[0])
  })
})

function throwsAtOnce(): never {
  throw new Error('сразу')
}

describe('повторный вызов во время первого', () => {
  test('того же действия присоединяется к идущему, другого — идёт сам', async () => {
    const { run, isRunning } = useOperation()
    const { answers, sent, send } = held()
    const first = run('/api/double', { body: 1 }, send)
    const double = run('/api/double', { body: 1 }, send)
    const other = run('/api/double', { body: 2 }, send)
    expect(sent).toHaveLength(2)
    expect(sent[1]).not.toBe(sent[0])
    expect(isRunning.value).toBe(true)

    answers[0]!.resolve('первый')
    expect(await Promise.all([first, double])).toEqual(['первый', 'первый'])
    expect(isRunning.value).toBe(true)
    answers[1]!.resolve('второй')
    expect(await other).toBe('второй')
    expect(isRunning.value).toBe(false)
  })

  test('брошенное сразу — отказ, а не вечно идущее действие', async () => {
    const { run, isRunning } = useOperation()
    await expect(run('/api/boom', {}, throwsAtOnce)).rejects.toThrow('сразу')
    expect(isRunning.value).toBe(false)
    expect(await run('/api/boom', {}, async () => 'снова')).toBe('снова')
  })
})
