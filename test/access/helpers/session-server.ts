import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

/* Server of the page `session-kit.ts` runs on: HTML with the package's script in <head>, the page's code and
   the Better Auth endpoints. The test decides what a session read gets in response and when. */

/** A drop before the response, a drop mid-body, silence or a failure status. */
export type Failure = 'drop' | 'cut' | 'silent' | number

interface State {
  /** Contents of the `<script>` in <head>. */
  script: string
  /** Name of the file with the page's code: a new rollout has a different one. */
  codeFile: string
  /** Response to a session read; a promise means the response is still on its way. */
  answer: (request: IncomingMessage) => object | null | Promise<object | null>
  /** What to answer the next reads with instead of it, in order. */
  failures: Failure[]
  /** Session reads that arrived: the address with its query. */
  reads: string[]
}

export interface SessionServer extends State {
  origin: string
  /** The page's code is "still loading" until the returned function is called. */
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
    /* A connection serves one request: the browser would itself retry one dropped on an already open connection. */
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
