import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { isConnectionClosed, isNotConnected, retryOnFreshConnection } from '../../src/net/index.ts'

const coded = (code: string): Error => Object.assign(new Error('сеть'), { code })

describe('isConnectionClosed', () => {
  test('код ищется в самой ошибке и в причинах, в том числе на прототипе', () => {
    class RedisLikeError extends Error {}
    Object.defineProperty(RedisLikeError.prototype, 'code', { value: 'ERR_REDIS_CONNECTION_CLOSED' })

    expect(isConnectionClosed(coded('ECONNRESET'))).toBe(true)
    expect(
      isConnectionClosed(new Error('внешняя', { cause: new Error('ofetch', { cause: coded('ECONNRESET') }) })),
    ).toBe(true)
    expect(isConnectionClosed(new RedisLikeError('closed'))).toBe(true)
  })

  test.each<[string, unknown]>([
    ['текст без кода', new Error('ECONNRESET')],
    ['соединение не открылось', coded('ECONNREFUSED')],
    ['вышел срок', new DOMException('The operation timed out.', 'TimeoutError')],
    ['не ошибка', 'ECONNRESET'],
    ['ничего', undefined],
  ])('не обрыв: %s', (_name, error) => {
    expect(isConnectionClosed(error)).toBe(false)
  })

  test('циклическая причина не вешает разбор', () => {
    const loop = new Error('петля')
    loop.cause = loop

    expect(isConnectionClosed(loop)).toBe(false)
  })
})

/* A server that closes the connection without replying to its nth request (`closeOn`): this is how the
   client sees a keep-alive socket closed at the very moment the pool handed it to a request. Requests are
   recorded as `<connection>:<method>`. */
const running: { stop: (force: boolean) => void }[] = []

function startClosingServer(closeOn: (served: number) => boolean) {
  const requests: string[] = []
  let connections = 0
  const listener = Bun.listen<{ id: number; served: number }>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        connections += 1
        socket.data = { id: connections, served: 0 }
      },
      data(socket, chunk) {
        socket.data.served += 1
        requests.push(`${String(socket.data.id)}:${chunk.toString().split(' ', 1)[0] ?? ''}`)
        if (closeOn(socket.data.served)) socket.end()
        else socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok')
      },
    },
  })
  running.push(listener)
  return { origin: `http://127.0.0.1:${String(listener.port)}`, requests }
}

afterEach(() => {
  for (const listener of running.splice(0)) listener.stop(true)
})

const post = (origin: string): Promise<Response> =>
  retryOnFreshConnection(({ fresh }) =>
    fetch(origin, { method: 'POST', body: 'x', ...(fresh ? { keepalive: false } : {}) }),
  )

describe('retryOnFreshConnection на настоящем сервере', () => {
  test('контроль: без повтора POST в закрытый сокет пула падает. Перестал падать — модуль можно снимать', async () => {
    const { origin, requests } = startClosingServer((served) => served > 1)
    await (await fetch(origin)).text()

    await expect(fetch(origin, { method: 'POST', body: 'x' })).rejects.toMatchObject({ code: 'ECONNRESET' })
    expect(requests).toEqual(['1:GET', '1:POST'])
  })

  test('тот же POST уходит заново на новом соединении', async () => {
    const { origin, requests } = startClosingServer((served) => served > 1)
    await (await fetch(origin)).text()

    expect((await post(origin)).status).toBe(200)
    expect(requests).toEqual(['1:GET', '1:POST', '2:POST'])
  })

  test('рвётся и новое — ошибка наружу после единственного повтора', async () => {
    const { origin, requests } = startClosingServer(() => true)

    await expect(post(origin)).rejects.toMatchObject({ code: 'ECONNRESET' })
    expect(requests).toEqual(['1:POST', '2:POST'])
  })

  test('порт не слушает: запрос точно не дошёл, и его не повторяют', async () => {
    const { origin } = startClosingServer(() => true)
    for (const listener of running.splice(0)) listener.stop(true)
    let calls = 0

    const error = await retryOnFreshConnection(() => {
      calls += 1
      return fetch(origin, { method: 'POST', body: 'x' })
    }).catch((failure: unknown) => failure)

    expect(isNotConnected(error)).toBe(true)
    expect(calls).toBe(1)
  })
})

/* The i-th attempt returns the i-th outcome. */
function attempts<T>(...outcomes: (T | Error)[]) {
  const seen: { fresh: boolean; leftMs: number }[] = []
  const run = async (attempt: { fresh: boolean; leftMs: number }): Promise<T> => {
    seen.push(attempt)
    const outcome = outcomes[seen.length - 1]
    if (outcome === undefined || outcome instanceof Error) throw outcome ?? new Error('лишняя попытка')
    return outcome
  }
  return { seen, run }
}

describe('retryOnFreshConnection: срок и условия', () => {
  test('повтор получает остаток срока, а не новый', async () => {
    const { seen, run } = attempts(coded('ECONNRESET'), 'ok')
    const clock = spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(1_500)
    const answer = await retryOnFreshConnection(run, { budgetMs: 5_000 })
    clock.mockRestore()

    expect(answer).toBe('ok')
    expect(seen).toEqual([
      { fresh: false, leftMs: 5_000 },
      { fresh: true, leftMs: 3_500 },
    ])
  })

  test('срок съеден первой попыткой — повтора нет', async () => {
    const first = coded('ECONNRESET')
    const { seen, run } = attempts<string>(first, 'ok')

    await expect(retryOnFreshConnection(run, { budgetMs: 0 })).rejects.toBe(first)
    expect(seen).toHaveLength(1)
  })

  test('что ещё повторять, решает вызывающий: своя ошибка и свой ответ', async () => {
    expect(
      await retryOnFreshConnection(attempts(coded('ECONNREFUSED'), 'ok').run, { retryError: isNotConnected }),
    ).toBe('ok')
    expect(await retryOnFreshConnection(attempts(503, 200).run, { retryValue: (status) => status >= 500 })).toBe(200)
    expect(await retryOnFreshConnection(attempts(503, 200).run)).toBe(503)
  })
})
