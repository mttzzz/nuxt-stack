import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { build, createNitro, prepare } from 'nitro/builder'

import { registerUnknownApi, UNKNOWN_API_HANDLER } from '../../src/version/unknown-api.ts'
import { until } from '../deploy-guard/helpers/app.ts'

/* Чья ручка отвечает на `/api/**`: настоящая сборка Nitro с файлами «проекта», своя на вариант. */

setDefaultTimeout(60_000)

const ROOT = join(import.meta.dir, '.output/nitro')
const PACKAGE = 'ROUTE_NOT_FOUND'
const servers: { kill: () => void; exited: Promise<number> }[] = []

afterAll(async () => {
  for (const server of servers) server.kill()
  await Promise.all(servers.map((server) => server.exited))
  await rm(ROOT, { recursive: true, force: true })
})

const answers = (name: string) =>
  `import { defineHandler } from 'nitro'\n\nexport default defineHandler(() => '${name}')\n`

/** Собирает проект из этих файлов с ручкой пакета и отвечает его сервером: тело ответа или код отказа. */
async function serve(name: string, files: Record<string, string>, routes: Record<string, string> = {}) {
  const dir = join(ROOT, name)
  await rm(dir, { recursive: true, force: true })
  await Promise.all(
    Object.entries(files).map(async ([file, text]) => {
      await mkdir(dirname(join(dir, file)), { recursive: true })
      await writeFile(join(dir, file), text)
    }),
  )
  const nitro = await createNitro({
    rootDir: dir,
    serverDir: './server',
    preset: 'bun',
    compatibilityDate: '2026-12-01',
    features: { websocket: true },
    logLevel: 0,
    routes,
  })
  registerUnknownApi(nitro)
  await prepare(nitro)
  await build(nitro)
  const registered = nitro.routing.routes.routes
    .flatMap(({ data }) => data)
    .some(({ handler }) => handler === UNKNOWN_API_HANDLER)
  await nitro.close()

  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = probe
  await probe.stop(true)
  const server = Bun.spawn(['bun', '.output/server/index.mjs'], {
    cwd: dir,
    env: { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port) },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  servers.push(server)
  const url = `http://127.0.0.1:${String(port)}`
  await until(async () => (await fetch(url).catch(() => undefined)) !== undefined, 'сервер не ответил', 30_000)
  return {
    url,
    /** Есть ли пакетная ручка в таблице маршрутов: по ней сверяются гарды и тесты доступа. */
    registered,
    async ask(path: string, method = 'GET'): Promise<string> {
      const response = await fetch(url + path, { method })
      const text = await response.text()
      if (response.ok) return text
      const body: { data?: { code?: string } } = JSON.parse(text)
      return body.data?.code ?? String(response.status)
    },
  }
}

describe('своя ловушка проекта главнее', () => {
  test.each([
    ['server/api/[...].ts', 'bare'],
    ['server/api/[...slug].ts', 'named'],
    ['server/routes/api/[...path].ts', 'routes'],
  ])('%s', async (file, name) => {
    const app = await serve(name, { [file]: answers('project') })

    expect(await app.ask('/api/nope')).toBe('project')
    expect(await app.ask('/api/a/b', 'POST')).toBe('project')
    expect(app.registered).toBe(false)
  })

  test.each([
    ['/api/**', 'configured'],
    ['/api/**:rest', 'configured-named'],
    ['/api/:path(.*)', 'configured-pattern'],
  ])('%s из настроек, под любым именем файла', async (route, name) => {
    const app = await serve(name, { 'other.ts': answers('project') }, { [route]: './other.ts' })

    expect(await app.ask('/api/nope', 'PUT')).toBe('project')
    expect(app.registered).toBe(false)
  })

  test('только на GET — остальные методы отвечает пакет', async () => {
    const app = await serve('get-only', { 'server/api/[...].get.ts': answers('project') })

    expect(await app.ask('/api/nope')).toBe('project')
    expect(await app.ask('/api/nope', 'POST')).toBe(PACKAGE)
    expect(app.registered).toBe(true)
  })
})

test('живые ручки точнее: вход, туннель, иконки и сокет на своих местах', async () => {
  const app = await serve('live', {
    'server/api/auth/[...all].ts': answers('auth'),
    'server/api/_nuxt_icon/[collection].ts': answers('icon'),
    'server/api/sentry-tunnel.post.ts': answers('tunnel'),
    'server/api/ws.ts': `import { defineWebSocketHandler } from 'nitro'

export default defineWebSocketHandler({
  open(peer) {
    peer.send('socket')
  },
})
`,
  })

  expect(await app.ask('/api/auth/sign-in/email', 'POST')).toBe('auth')
  expect(await app.ask('/api/_nuxt_icon/lucide.json')).toBe('icon')
  expect(await app.ask('/api/sentry-tunnel', 'POST')).toBe('tunnel')
  expect(await app.ask('/api/sentry-tunnel')).toBe(PACKAGE)
  expect(await app.ask('/api/nope', 'POST')).toBe(PACKAGE)
  const first = await new Promise((resolve, reject) => {
    const socket = new WebSocket(`${app.url.replace('http', 'ws')}/api/ws`)
    socket.addEventListener('message', ({ data }) => {
      socket.close()
      resolve(data)
    })
    socket.addEventListener('error', reject)
  })
  expect(first).toBe('socket')
})
