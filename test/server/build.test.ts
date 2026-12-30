import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'

import {
  buildFixture,
  type FixtureOptions,
  installFixture,
  removeFixture,
  type RunningServer,
  startDev,
  startServer,
} from './helpers/fixture.ts'

/* A real `nuxt build` of a project that has the package in node_modules, and the built server under Bun. */

const BUILD_TIMEOUT_MS = 120_000

const directories: string[] = []

async function install(without?: readonly string[]): Promise<string> {
  const dir = await installFixture(without)
  directories.push(dir)
  return dir
}

afterAll(async () => {
  await Promise.all(directories.map(removeFixture))
})

/* An upgrade request without a WebSocket client: shows what the server answered if the socket did not open. */
const upgrade = (server: RunningServer, path: string): Promise<Response> =>
  fetch(server.origin + path, {
    headers: {
      connection: 'upgrade',
      upgrade: 'websocket',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'sec-websocket-version': '13',
    },
  })

describe('проект без сокетов, crossws не установлен', () => {
  let dir: string

  beforeAll(async () => {
    dir = await install(['crossws'])
    await buildFixture(dir)
  }, BUILD_TIMEOUT_MS)

  test('сервер слушает все интерфейсы, хотя окружение просит localhost: проба приходит на адрес пода', async () => {
    const server = await startServer(dir)
    const address = Object.values(networkInterfaces())
      .flat()
      .find((item) => item?.family === 'IPv4' && !item.internal)?.address

    const response = await fetch(`http://${address ?? ''}:${new URL(server.origin).port}/api/health`)

    expect(await response.json()).toEqual({ status: 'ok' })
    server.kill('SIGTERM')
    expect(await server.exited).toBe(0)
  })

  test('апгрейд получает обычный ответ приложения', async () => {
    const server = await startServer(dir)

    expect(await (await upgrade(server, '/api/health')).json()).toEqual({ status: 'ok' })
    server.kill('SIGTERM')
    await server.exited
  })

  test('SIGTERM посреди запросов: готовность снята сразу, ответы доставлены, пулы закрыты после них и по порядку', async () => {
    const server = await startServer(dir)
    const slow = (id: string, ms: number): Promise<Response> =>
      fetch(`${server.origin}/api/slow?id=${id}&ms=${String(ms)}`, { method: 'POST' })
    const ready = async (): Promise<unknown> => {
      const response = await fetch(`${server.origin}/api/health/ready`)
      return [response.status, await response.json()]
    }
    expect(await ready()).toEqual([503, { status: 'starting', startup: { db: 'pending', jobs: 'off' } }])
    expect(await ready()).toEqual([200, { status: 'ready', startup: { db: 'passed', jobs: 'off' } }])

    const early = slow('early', 700)
    await server.printed('start early')
    server.kill('SIGTERM')
    await server.printed('step jobs')
    expect(await ready()).toEqual([503, { status: 'shutting_down' }])
    /* Arrived after the signal and will finish later than the first one. */
    const late = slow('late', 1_000)
    await server.printed('start late')
    server.kill('SIGINT')

    expect(await (await early).json()).toEqual({ id: 'early', poolOpen: true })
    expect(await (await late).json()).toEqual({ id: 'late', poolOpen: true })
    expect(await server.exited).toBe(0)
    expect([...server.output().matchAll(/^step (?<name>.+)$/gmu)].map((match) => match.groups?.name)).toEqual([
      'jobs',
      'redis',
      'postgres',
    ])
  })

  test('работа, оставленная через waitUntil, доигрывает до закрытия пулов, хотя её запрос давно отвечен', async () => {
    const server = await startServer(dir)
    expect(await (await fetch(`${server.origin}/api/after`, { method: 'POST' })).json()).toEqual({ ok: true })

    server.kill('SIGTERM')

    expect(await server.exited).toBe(0)
    expect(server.output()).toContain('после ответа, пул открыт')
  })
})

/* Without a handler the signal to PID 1 would be lost, while here, outside a pod, the process would die
   with code 143: zero means the handler exists. */
describe('проект, который не подключил плагин выключения', () => {
  let dir: string

  beforeAll(async () => {
    dir = await install()
    await rm(join(dir, 'server/plugins/shutdown.ts'))
    await buildFixture(dir)
  }, BUILD_TIMEOUT_MS)

  test('SIGTERM завершает простаивающий процесс за секунду, и лог говорит, что плагина нет', async () => {
    const server = await startServer(dir)
    const startedAt = performance.now()

    server.kill('SIGTERM')

    expect(await server.exited).toBe(0)
    expect(performance.now() - startedAt).toBeLessThan(1_000)
    expect(server.output()).toContain('плагина выключения нет')
  })

  test('запрос в работе получает свой ответ', async () => {
    const server = await startServer(dir)
    const slow = fetch(`${server.origin}/api/slow?id=slow&ms=500`, { method: 'POST' })
    await server.printed('start slow')

    server.kill('SIGTERM')

    expect(await (await slow).json()).toEqual({ id: 'slow', poolOpen: true })
    expect(await server.exited).toBe(0)
  })
})

/* Opens a socket and sends a frame: the app's first answer and the code the connection was then closed with. */
function openSocket(server: RunningServer, frame: string) {
  const socket = new WebSocket(`${server.origin.replace('http', 'ws')}/api/ws`)
  const closed = Promise.withResolvers<number>()
  const answer = Promise.withResolvers<string>()
  socket.addEventListener('open', () => {
    socket.send(frame)
  })
  socket.addEventListener('message', ({ data }) => {
    answer.resolve(String(data))
  })
  socket.addEventListener('close', ({ code }) => {
    answer.reject(new Error(`сокет закрыт с кодом ${String(code)} без ответа`))
    closed.resolve(code)
  })
  return { socket, answer: answer.promise, closed: closed.promise }
}

describe('проект с сокетом и расписанием Nitro', () => {
  const MAX_FRAME_BYTES = 1_024
  const OPTIONS: FixtureOptions = {
    server: {
      idleTimeoutSeconds: 1,
      websocket: { path: '/api/ws', maxFrameBytes: MAX_FRAME_BYTES, backpressureLimitBytes: 262_144 },
    },
    nitro: { experimental: { tasks: true }, scheduledTasks: { '* * * * * *': ['tick'] } },
  }
  let dir: string
  let server: RunningServer

  beforeAll(async () => {
    dir = await install()
    await buildFixture(dir, OPTIONS)
    server = await startServer(dir)
  }, BUILD_TIMEOUT_MS)

  /* No drain: the handler of the dropped connection below is still running, and shutdown would dutifully wait for it. */
  afterAll(() => {
    server.kill('SIGKILL')
  })

  test('кадр в пределах лимита доходит до приложения, на большем соединение рвётся', async () => {
    const { socket, answer, closed } = openSocket(server, 'x'.repeat(MAX_FRAME_BYTES))

    expect(await answer).toBe(`echo ${'x'.repeat(MAX_FRAME_BYTES)}`)
    socket.send('x'.repeat(MAX_FRAME_BYTES + 1))
    expect(await closed).toBe(1009)
  })

  test('открытый сокет — не запрос в работе: выключение его не ждёт', async () => {
    const own = await startServer(dir)
    const { answer, closed } = openSocket(own, 'ping')
    await answer

    own.kill('SIGTERM')

    expect(await own.exited).toBe(0)
    expect(own.output()).not.toContain('оборваны')
    await closed
  })

  test('задача Nitro запускается по расписанию, а начатую выключение дожидается до закрытия пулов', async () => {
    const own = await startServer(dir)
    await own.printed('tick start')

    own.kill('SIGTERM')

    expect(await own.exited).toBe(0)
    expect(own.output()).toContain('tick done, pool open')
  })

  test('в dev сокет открывается тоже, хотя вход там — самого Nitro', async () => {
    const dev = await startDev(dir, OPTIONS)
    const { socket, answer } = openSocket(dev, 'ping')

    expect(await answer).toBe('echo ping')
    expect(dev.output()).not.toContain('[nuxt-stack')
    socket.close()
    dev.kill('SIGTERM')
    await dev.exited
  }, 60_000)

  test.each(['/api/ws/', '/api/%77s', '/API/ws', '/', '/api/health'])(
    'апгрейд мимо пути сокета — 404, даже если такая ручка есть: %s',
    async (path) => {
      expect((await upgrade(server, path)).status).toBe(404)
    },
  )

  test('отказ приложения доходит до клиента, а не открывает сокет без хуков', async () => {
    const byHook = await upgrade(server, '/api/ws?stranger')
    const byMiddleware = await upgrade(server, '/api/ws?closed')

    expect([byHook.status, await byHook.text()]).toEqual([401, 'кто вы?'])
    expect([byMiddleware.status, await byMiddleware.text()]).toEqual([403, 'закрыто'])
  })

  test('обычные запросы идут мимо сокета', async () => {
    expect(await (await fetch(`${server.origin}/api/health`)).json()).toEqual({ status: 'ok' })
  })

  /* Bun's default is 10 seconds, so a disconnect earlier than that means the setting reached Bun. */
  test('молчащее соединение живёт столько, сколько задал проект', async () => {
    const startedAt = performance.now()

    await expect(fetch(`${server.origin}/api/slow?id=idle&ms=9000`, { method: 'POST' })).rejects.toMatchObject({
      code: 'ECONNRESET',
    })

    expect(performance.now() - startedAt).toBeLessThan(8_000)
  }, 15_000)
})

describe('ошибки настройки останавливают сборку', () => {
  test.each([
    ['пресет не bun', { nitro: { preset: 'node-server' } }, 'а выбран node-server'],
    ['у проекта свой вход', { nitro: { entry: './server/entry.ts' } }, 'у проекта свой nitro.entry'],
    ['настройки остались в server/server.ts', { nitro: { serverEntry: './server/pool.ts' } }, 'вход пакета не читает'],
    ['сокеты включены только в Nitro', { nitro: { features: { websocket: true } } }, 'stack.server.websocket не задан'],
    [
      'звёздочка не на всю часть пути',
      { server: { bodyLimitsMb: { '/api/files/**': 500 } } },
      'звёздочка заменяет ровно одну часть пути',
    ],
  ])(
    '%s',
    async (_name, options, message) => {
      await expect(buildFixture(await install(), options)).rejects.toThrow(message)
    },
    BUILD_TIMEOUT_MS,
  )
})
