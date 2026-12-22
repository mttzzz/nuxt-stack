import { afterEach, beforeEach, describe, expect, jest, type Mock, spyOn, test } from 'bun:test'

import { getWebSocketHooks } from 'crossws'
import bunAdapter from 'crossws/adapters/bun'
import { H3 } from 'nitro/h3'

import { registerReader } from '../../src/access/server/session.ts'
import { defineLiveSocket, type LiveSocket, type LiveSocketOptions } from '../../src/live/server.ts'

/* Настоящий Bun-сервер с адаптером crossws, как в сборке; сессию читает поддельный читатель вместо Better Auth. */

let reads = 0
/** Пока не разрешён, чтение сессии висит. */
let gate: Promise<unknown> | undefined

registerReader({
  async read(headers) {
    reads += 1
    await gate
    const cookie = headers.get('cookie') ?? ''
    const id = /user=(?<id>\w+)/u.exec(cookie)?.groups?.id
    if (id === 'down') throw new Error('база недоступна')
    const fresh = new Headers()
    if (cookie.includes('renew')) {
      fresh.append('set-cookie', 'first=1')
      fresh.append('set-cookie', 'second=2')
    }
    return {
      headers: fresh,
      response:
        id === undefined
          ? null
          : { user: { id, permissions: [] }, session: { id: `session-${id}`, token: `token-${id}` } },
    }
  },
  isBanned: (user) => user.id === 'banned',
})

interface Data {
  sessionId: string
}

const servers: { stop: (force: boolean) => Promise<void> }[] = []
const sockets: WebSocket[] = []
let warn: Mock<typeof console.warn>

beforeEach(() => {
  reads = 0
  gate = undefined
  warn = spyOn(console, 'warn').mockImplementation(() => {})
  spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  jest.useRealTimers()
  for (const socket of sockets.splice(0)) socket.close()
  await Promise.all(servers.splice(0).map((server) => server.stop(true)))
  jest.restoreAllMocks()
})

/** Каналы — `all` и `user:<id>`, данные пира — `session` из адреса. */
const authorize: LiveSocketOptions<Data>['authorize'] = ({ request, user }) => ({
  channels: ['all', `user:${user.id}`],
  data: { sessionId: new URL(request.url).searchParams.get('session') ?? 's1' },
})

function serve(options: Partial<LiveSocketOptions<Data>> = {}): { live: LiveSocket<Data>; port: number } {
  const live = defineLiveSocket<Data>({ authorize, ...options })
  const app = new H3().all('/**', live.handler)
  const adapter = bunAdapter({
    async resolve(request) {
      await app.fetch(request)
      return getWebSocketHooks(request)!
    },
  })
  const server = Bun.serve({
    port: 0,
    websocket: adapter.websocket,
    fetch: (request, bun) => adapter.handleUpgrade(request, bun),
  })
  servers.push(server)
  return { live, port: server.port! }
}

/* Ждёт настоящего ввода-вывода сокета, поэтому часы тут настоящие (`Date`: `performance.now` тесты подменяют). */
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('условие не наступило за 4 с')
    const { promise, resolve } = Promise.withResolvers<void>()
    setImmediate(resolve)
    // oxlint-disable-next-line no-await-in-loop -- ожидание события сервера
    await promise
  }
}

function connect(port: number, user: string, options: { session?: string; headers?: Record<string, string> } = {}) {
  const { session = 's1', headers = {} } = options
  /* Bun принимает заголовки вторым аргументом, а конструктор из lib.dom — только подпротоколы. */
  const socket: WebSocket = Reflect.construct(WebSocket, [
    `ws://127.0.0.1:${port}/api/ws?session=${session}`,
    { headers: { cookie: `user=${user}`, ...headers } },
  ])
  sockets.push(socket)
  const frames: string[] = []
  const opened = Promise.withResolvers<boolean>()
  const closed = Promise.withResolvers<number>()
  socket.addEventListener('open', () => {
    opened.resolve(true)
  })
  socket.addEventListener('message', ({ data }) => {
    frames.push(String(data))
  })
  socket.addEventListener('close', ({ code }) => {
    opened.resolve(false)
    closed.resolve(code)
  })
  return { socket, frames, opened: opened.promise, closed: closed.promise }
}

/* Апгрейд без клиента WebSocket: видно, чем сервер отказал. */
const refusal = (port: number, cookie: string, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${port}/api/ws`, {
    headers: {
      cookie,
      connection: 'upgrade',
      upgrade: 'websocket',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'sec-websocket-version': '13',
      ...headers,
    },
  })

/** Рукопожатие по голому TCP: заголовки ответа 101 и обрыв в нужный миг. */
async function handshake(port: number, cookie: string) {
  const head = Promise.withResolvers<string>()
  let received = ''
  const socket = await Bun.connect({
    hostname: '127.0.0.1',
    port,
    socket: {
      data(_socket, chunk) {
        received += chunk.toString()
        if (received.includes('\r\n\r\n')) head.resolve(received)
      },
    },
  })
  socket.write(
    `GET /api/ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
      `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nCookie: ${cookie}\r\n\r\n`,
  )
  return { head: head.promise, end: () => socket.end(), terminate: () => socket.terminate() }
}

describe('отказ приходит HTTP-ответом до 101', () => {
  test.each<[string, number, string, string]>([
    ['гость', 401, 'UNAUTHORIZED', ''],
    ['сессию не прочитали', 503, 'SESSION_UNAVAILABLE', 'user=down'],
    ['заблокированный', 403, 'ACCOUNT_BANNED', 'user=banned'],
    ['authorize отказал', 403, 'FORBIDDEN', 'user=nobody'],
    ['authorize упал', 503, 'SESSION_UNAVAILABLE', 'user=crash'],
  ])('%s: %d %s', async (_name, status, code, cookie) => {
    const { live, port } = serve({
      authorize: ({ user }) => {
        if (user.id === 'crash') throw new Error('база недоступна')
        return user.id !== 'nobody' && { channels: ['all'] }
      },
    })

    const response = await refusal(port, cookie)

    expect(response.status).toBe(status)
    expect(await response.json()).toMatchObject({ statusCode: status, data: { code }, message: expect.any(String) })
    expect(response.headers.get('retry-after')).toBe(status === 503 ? '5' : null)
    expect(live.size()).toBe(0)
  })

  test('чужой Origin — 403 без чтения сессии; тот же хост с другой схемой и запрос без Origin проходят', async () => {
    const { port } = serve()

    for (const origin of ['https://evil.example.com', `http://127.0.0.1:${port + 1}`, 'null']) {
      // oxlint-disable-next-line no-await-in-loop -- по одному, чтобы видеть, какой прошёл
      expect((await refusal(port, 'user=alice', { origin })).status).toBe(403)
    }
    expect(reads).toBe(0)

    expect(await connect(port, 'alice', { headers: { origin: `https://127.0.0.1:${port}` } }).opened).toBe(true)
    expect(await connect(port, 'alice').opened).toBe(true)
  })

  test('полный под отвечает 503, не читая сессию', async () => {
    const { port } = serve({ limits: { pod: 1 } })
    expect(await connect(port, 'alice').opened).toBe(true)

    const response = await refusal(port, 'user=bob')

    expect(response.status).toBe(503)
    expect(reads).toBe(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  test('апгрейды, читающие сессию, тоже занимают места пода', async () => {
    const { port } = serve({ limits: { pod: 1 } })
    const session = Promise.withResolvers<void>()
    gate = session.promise
    const first = connect(port, 'alice')
    await until(() => reads === 1)

    expect((await refusal(port, 'user=bob')).status).toBe(503)
    expect(reads).toBe(1)

    session.resolve()
    expect(await first.opened).toBe(true)
  })

  test('предел пользователя — 429, другому можно, а закрытый сокет освобождает место', async () => {
    const { live, port } = serve({ limits: { user: 1 } })
    const first = connect(port, 'alice')
    await first.opened

    expect((await refusal(port, 'user=alice')).status).toBe(429)
    expect(await connect(port, 'bob').opened).toBe(true)

    first.socket.close()
    await until(() => live.size() === 1)
    expect(await connect(port, 'alice').opened).toBe(true)
  })

  test('место клиента, пропавшего во время апгрейда, освобождается по сроку', async () => {
    const asked = Promise.withResolvers<void>()
    const { live, port } = serve({
      limits: { pod: 1 },
      /* alice отвечаем, когда сервер уже заметил обрыв: тогда Bun не поднимет сокет и не позовёт ни open, ни close. */
      authorize: async (authorization) => {
        if (authorization.user.id === 'alice') {
          const gone = Promise.withResolvers<void>()
          authorization.request.signal.addEventListener('abort', () => {
            gone.resolve()
          })
          asked.resolve()
          await gone.promise
        }
        return authorize(authorization)
      },
    })
    jest.useFakeTimers()
    const vanishing = await handshake(port, 'user=alice')
    await asked.promise
    vanishing.terminate()
    await until(() => live.size() === 1)
    expect((await refusal(port, 'user=bob')).status).toBe(503)

    jest.advanceTimersByTime(10_000)

    expect(live.size()).toBe(0)
    expect(await connect(port, 'bob').opened).toBe(true)
  })

  test('продлённая чтением cookie уходит с ответом 101', async () => {
    const { port } = serve()
    const { head, end } = await handshake(port, 'user=alice; renew=1')

    const response = await head
    end()

    expect(response).toStartWith('HTTP/1.1 101')
    expect(response.toLowerCase()).toContain('set-cookie: first=1\r\n')
    expect(response.toLowerCase()).toContain('set-cookie: second=2\r\n')
  })
})

/** `onOpen`, который ждёт: `started` — начался, `finish` — отпускает. */
function slowOpen(outcome: 'answers' | 'fails' = 'answers') {
  const started = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  return {
    started: started.promise,
    finish: () => {
      released.resolve()
    },
    onOpen: async (peer: { send: (text: string) => void }) => {
      started.resolve()
      await released.promise
      if (outcome === 'fails') throw new Error('дайджест не прочитан')
      peer.send('first')
    },
  }
}

describe('первый кадр', () => {
  test('пока onOpen не закончил, кадры send ждут и идут после его кадра', async () => {
    const slow = slowOpen()
    const { live, port } = serve({ onOpen: slow.onOpen })
    const client = connect(port, 'alice')
    await slow.started

    live.send('all', 'a')
    live.send('user:alice', 'b')
    slow.finish()
    await until(() => client.frames.length === 3)
    live.send('all', 'c')
    await until(() => client.frames.length === 4)

    expect(client.frames).toEqual(['first', 'a', 'b', 'c'])
  })

  test('очередь — 64 кадра, дальше напрямую и одна строка в лог', async () => {
    const slow = slowOpen()
    const { live, port } = serve({ onOpen: slow.onOpen })
    const client = connect(port, 'alice')
    await slow.started
    const sent = Array.from({ length: 70 }, (_, index) => String(index))

    for (const text of sent) live.send('all', text)
    await until(() => client.frames.length === 6)
    expect(client.frames).toEqual(sent.slice(64))
    slow.finish()
    await until(() => client.frames.length === 71)

    expect(client.frames).toEqual([...sent.slice(64), 'first', ...sent.slice(0, 64)])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  test('упавший onOpen не оставляет сокет глухим', async () => {
    const slow = slowOpen('fails')
    const { live, port } = serve({ onOpen: slow.onOpen })
    const client = connect(port, 'alice')
    await slow.started

    live.send('all', 'a')
    slow.finish()
    await until(() => client.frames.length === 1)
    live.send('all', 'b')
    await until(() => client.frames.length === 2)

    expect(client.frames).toEqual(['a', 'b'])
  })

  test('отозванному во время onOpen очередь не уходит', async () => {
    const slow = slowOpen()
    const { live, port } = serve({ onOpen: slow.onOpen })
    const client = connect(port, 'alice')
    await slow.started

    live.send('all', 'secret')
    live.close('user:alice', { code: 4401 })
    slow.finish()

    expect(await client.closed).toBe(4401)
    expect(client.frames).toEqual([])
  })
})

describe('close и send', () => {
  test('закрывает только сокеты канала, прошедшие where, и следующий кадр их уже не находит', async () => {
    const { live, port } = serve()
    const revoked = connect(port, 'alice', { session: 's1' })
    const sameUser = connect(port, 'alice', { session: 's2' })
    const stranger = connect(port, 'bob', { session: 's1' })
    await Promise.all([revoked.opened, sameUser.opened, stranger.opened])
    await until(() => live.size() === 3)

    live.close('user:alice', { code: 4401, where: (data) => data.sessionId === 's1' })
    expect(live.size()).toBe(2)
    live.send('all', 'after')
    live.send('user:bob', 'personal')
    live.send('user:nobody', 'lost')

    expect(await revoked.closed).toBe(4401)
    await until(() => sameUser.frames.length === 1 && stranger.frames.length === 2)
    expect(revoked.frames).toEqual([])
    expect(sameUser.frames).toEqual(['after'])
    expect(stranger.frames).toEqual(['after', 'personal'])
    expect(sameUser.socket.readyState).toBe(WebSocket.OPEN)
    expect(stranger.socket.readyState).toBe(WebSocket.OPEN)
  })

  test.each<[string, string, number]>([
    ['отзыв своей сессии', 's1', 401],
    ['отзыв чужой сессии', 's2', 101],
  ])('%s, пока апгрейд ждёт authorize: %s → %d', async (_name, revoked, status) => {
    const decided = Promise.withResolvers<void>()
    let asked = false
    const { live, port } = serve({
      authorize: async (authorization) => {
        asked = true
        await decided.promise
        return authorize(authorization)
      },
    })
    const answer = handshake(port, 'user=alice')
    await until(() => asked)

    live.close('user:alice', { code: 4401, where: (data) => data.sessionId === revoked })
    decided.resolve()
    const { head, end } = await answer

    expect(await head).toStartWith(`HTTP/1.1 ${status}`)
    end()
  })

  test('peer.close из хука снимает сокет с каналов сразу', async () => {
    const { live, port } = serve({
      onOpen: (peer) => {
        peer.send('reload')
        peer.close(4403)
        live.send('all', 'late')
      },
    })
    const client = connect(port, 'alice')

    expect(await client.closed).toBe(4403)
    expect(client.frames).toEqual(['reload'])
    expect(live.size()).toBe(0)
  })
})

describe('кадры клиента', () => {
  test('на ping отвечает пакет, а onMessage получает и его и отвечает следом', async () => {
    const { port } = serve({
      onMessage: (peer, text) => {
        peer.send(`got ${text} on ${[...peer.channels].join()} as ${peer.data.sessionId}`)
      },
    })
    const client = connect(port, 'alice')
    await client.opened

    client.socket.send('ping')
    await until(() => client.frames.length === 2)

    expect(client.frames).toEqual(['pong', 'got ping on all,user:alice as s1'])
  })

  test('поток сверх 10 кадров отбрасывается с одной строкой в лог, соединение живёт и через секунду принимает кадр', async () => {
    let now = 0
    spyOn(performance, 'now').mockImplementation(() => now)
    const received: string[] = []
    const { live, port } = serve({
      onMessage: (_peer, text) => {
        received.push(text)
      },
    })
    const flood = connect(port, 'alice')
    await flood.opened
    for (let index = 0; index < 40; index += 1) flood.socket.send(String(index))
    flood.socket.close()
    await until(() => live.size() === 0)
    expect(received).toHaveLength(10)
    expect(warn).toHaveBeenCalledTimes(1)

    const client = connect(port, 'alice')
    await client.opened
    for (let index = 0; index < 11; index += 1) client.socket.send(String(index))
    await until(() => warn.mock.calls.length === 2)
    now += 1_000
    client.socket.send('later')
    await until(() => received.at(-1) === 'later')

    expect(received).toHaveLength(21)
    expect(client.socket.readyState).toBe(WebSocket.OPEN)
  })

  test('ошибка onMessage не рвёт сокет', async () => {
    const { port } = serve({
      onMessage: async (_peer, text) => {
        if (text === 'bad') throw new Error('кадр не разобрать')
      },
    })
    const client = connect(port, 'alice')
    await client.opened

    client.socket.send('bad')
    client.socket.send('ping')
    await until(() => client.frames.length === 1)

    expect(client.frames).toEqual(['pong'])
  })
})
