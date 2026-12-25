import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

/* Сервер страницы, на которой работает `session-kit.ts`: HTML со скриптом пакета в <head>, код страницы и ручки Better Auth. Что и когда
   ответит чтение сессии, решает тест. */

/** Обрыв до ответа, обрыв посреди тела, молчание или статус отказа. */
export type Failure = 'drop' | 'cut' | 'silent' | number

interface State {
  /** Содержимое `<script>` в <head>. */
  script: string
  /** Имя файла с кодом страницы: у новой выкатки оно другое. */
  codeFile: string
  /** Ответ на чтение сессии; обещание — ответ ещё в пути. */
  answer: (request: IncomingMessage) => object | null | Promise<object | null>
  /** Чем ответить на следующие чтения вместо него, по порядку. */
  failures: Failure[]
  /** Дошедшие чтения сессии: адрес с query. */
  reads: string[]
}

export interface SessionServer extends State {
  origin: string
  /** Код страницы «ещё грузится», пока не позовут возвращённое. */
  holdCode: () => () => void
  reset: () => void
  stop: () => Promise<void>
}

const fresh = (): State => ({
  script: '',
  codeFile: 'kit.js',
  answer: () => null,
  failures: [],
  reads: [],
})

export async function startSessionServer(): Promise<SessionServer> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, 'session-kit.ts')],
    target: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!built.success) throw new AggregateError(built.logs, 'код страницы не собрался')
  const kit = await built.outputs[0]!.text()
  const state = fresh()
  let held: Promise<void> | undefined

  async function readSession(request: IncomingMessage, response: ServerResponse): Promise<void> {
    state.reads.push(request.url!)
    const failure = state.failures.shift()
    if (failure === 'silent') return
    if (failure === 'drop') {
      request.socket.destroy()
    } else if (failure === 'cut') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.write('{"session":')
      setTimeout(() => request.socket.destroy(), 50)
    } else if (failure !== undefined) {
      response.writeHead(failure).end('отказ')
    } else {
      const cookie = `reads=${String(state.reads.length)}; Path=/`
      const body = JSON.stringify(await state.answer(request))
      response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookie }).end(body)
    }
  }

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost')
    /* Соединение — на один запрос: оборванный на открытом браузер повторил бы сам. */
    response.setHeader('connection', 'close')
    if (pathname.endsWith('/get-session')) {
      void readSession(request, response)
    } else if (pathname.endsWith('/sign-in/email')) {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"token":"t1","user":{"id":"u1"}}')
    } else if (pathname === `/${state.codeFile}`) {
      void Promise.resolve(held).then(() => response.writeHead(200, { 'content-type': 'text/javascript' }).end(kit))
    } else if (request.headers.accept?.includes('text/html')) {
      response
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
        .end(`<!doctype html><script>${state.script}</script><script type="module" src="/${state.codeFile}"></script>`)
    } else {
      response.writeHead(404).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  return Object.assign(state, {
    origin: `http://localhost:${String((server.address() as AddressInfo).port)}`,
    holdCode() {
      const { promise, resolve } = Promise.withResolvers<void>()
      held = promise
      return resolve
    },
    reset() {
      held = undefined
      Object.assign(state, fresh())
    },
    async stop() {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  })
}
