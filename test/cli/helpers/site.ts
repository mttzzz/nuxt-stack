import { rename, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { buildFixture, installFixture } from '../../sentry/helpers/app.ts'

/* Портал на проде: собранная фикстура, её сервер и шлюз перед ним. */

const CLI = join(import.meta.dir, '../../../src/cli/index.ts')

/**
 * Собирает портал на этой версии пакета, каждый раз в новом каталоге: боевую сборку делает другая машина. Версия стоит и в пути к пакету,
 * как у потребителей с `linker = "isolated"`. Отдаёт каталог проекта.
 */
export async function buildSite(version: string, env: Record<string, string>): Promise<string> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, '../fixtures/site'),
    project: ['@iconify-json', '@nuxt', 'better-auth', 'tailwindcss'],
  })
  const modules = join(dir, 'node_modules')
  const store = join(modules, `.bun/@mttzzz+nuxt-stack@${version}`)
  await rename(join(modules, '.bun/nuxt-stack'), store)
  const own = join(store, 'node_modules/@mttzzz/nuxt-stack')
  const link = join(modules, '@mttzzz/nuxt-stack')
  await rm(link)
  await symlink(own, link)
  const manifest = Bun.file(join(own, 'package.json'))
  await Bun.write(manifest, JSON.stringify({ ...(await manifest.json()), version }))

  await buildFixture(dir, { ...env, SENTRY_DEFERRED_UPLOAD_FILE: join(dir, '.tmp/maps.json') })
  return dir
}

/** Ответ сервера, каким его отдаст шлюз. */
export interface Passing {
  status: number
  headers: Headers
  body: Buffer<ArrayBuffer>
  /** Сжимает ли его шлюз. */
  isCompressed: boolean
}

export type Spoil = (path: string, answer: Passing) => void | Promise<void>

export interface Site {
  /** Адрес сайта: шлюз. */
  url: string
  /** Портит ответы по дороге. */
  spoil: Spoil | undefined
  /** Что сервер записал в журнал за время `run`. */
  journalOf: (run: () => Promise<unknown>) => Promise<string>
  stop: () => Promise<void>
}

const GATEWAY_HEADERS = {
  age: '7',
  'alt-svc': 'h3=":443"; ma=86400',
  server: 'envoy',
  vary: 'Accept-Encoding',
  via: '1.1 gateway',
  'x-envoy-upstream-service-time': '3',
  'x-request-id': '7c1e8f0a',
}

/** О чём попросили сервер, по алфавиту: `POST /api/… "тело"`. */
export const requestsIn = (log: string): string[] =>
  Array.from(log.matchAll(/^\[request\] (?<line>.+)$/gmu), ({ groups }) => groups?.line ?? '').toSorted()

/** Сервер сборки из каталога проекта `dir`, за шлюзом. Что в портале сломано или настроено иначе, говорит `FIXTURE_FLAWS`. */
export async function startSite(
  dir: string,
  env: Record<string, string | undefined> = {},
  hostname = '127.0.0.1',
): Promise<Site> {
  let server = ''
  const damage: Pick<Site, 'spoil'> = { spoil: undefined }
  const gateway = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const forwarded = new Headers(request.headers)
      forwarded.set('x-forwarded-proto', 'http')
      const answer = await fetch(server + pathname + search, {
        method: request.method,
        headers: forwarded,
        body: request.body,
        redirect: 'manual',
      })
      const passing: Passing = {
        status: answer.status,
        headers: new Headers(answer.headers),
        body: Buffer.from(await answer.arrayBuffer()),
        isCompressed: true,
      }
      /* Настоящий шлюз делает это со всяким ответом: сжимает сам, поверх того, что сжала сборка, и подписывается. */
      passing.headers.delete('etag')
      for (const [name, value] of Object.entries(GATEWAY_HEADERS)) passing.headers.set(name, value)
      await damage.spoil?.(pathname, passing)
      const { status, headers, body, isCompressed } = passing
      for (const name of ['content-encoding', 'content-length']) headers.delete(name)
      if (body.length === 0) return new Response(null, { status, headers })
      if (!isCompressed) return new Response(body, { status, headers })
      headers.set('content-encoding', 'gzip')
      return new Response(Bun.gzipSync(body), { status, headers })
    },
  })
  const url = `http://${hostname}:${String(gateway.port)}`

  const child = Bun.spawn([process.execPath, 'server/index.mjs'], {
    cwd: join(dir, '.output'),
    env: { ...process.env, NODE_ENV: 'production', SENTRY_DISABLED: '1', PORT: '0', FIXTURE_ORIGIN: url, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let log = ''
  /** Ждёт строку журнала: проверяют его на каждом куске, который сервер написал. */
  const waiting = new Set<() => void>()
  const read = async (stream: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void> => {
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
      log += chunk
      for (const look of waiting) look()
    }
  }
  const ended = Promise.all([read(child.stdout), read(child.stderr)]).then((): never => {
    throw new Error(`сервер вышел раньше времени:\n${log}`)
  })
  /* Сервер, который остановил сам тест, — не ошибка: ждать его уже некому. */
  ended.catch(() => undefined)
  async function logged(pattern: RegExp): Promise<RegExpExecArray> {
    const { promise, resolve } = Promise.withResolvers<RegExpExecArray>()
    const look = (): void => {
      const found = pattern.exec(log)
      if (found !== null) resolve(found)
    }
    waiting.add(look)
    look()
    try {
      return await Promise.race([promise, ended])
    } finally {
      waiting.delete(look)
    }
  }
  const { groups } = await logged(/Listening on \S+:(?<port>\d+)\D/u)
  server = `http://127.0.0.1:${groups?.port ?? ''}`
  return Object.assign(damage, {
    url,
    async journalOf(run: () => Promise<unknown>) {
      const from = log.length
      await run()
      /* Последний запрос — свой: его строка говорит, что журнал дочитан. */
      const end = crypto.randomUUID()
      await fetch(`${url}/${end}`)
      const { index } = await logged(new RegExp(`^\\[request\\] GET /${end}$`, 'mu'))
      return log.slice(from, index)
    },
    async stop() {
      child.kill('SIGKILL')
      await Promise.all([child.exited, gateway.stop(true)])
    },
  })
}

/** Команда пакета из каталога проекта, как её зовёт человек или робот; `signal` её прерывает. */
export async function runCommand(
  dir: string,
  args: readonly string[],
  env: Record<string, string | undefined> = {},
  signal?: AbortSignal,
): Promise<{ code: number; output: string }> {
  const child = Bun.spawn([process.execPath, CLI, ...args], {
    cwd: dir,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
    ...(signal && { signal }),
  })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  return { code, output: stdout + stderr }
}
