import { rename, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { buildFixture, installFixture } from '../../sentry/helpers/app.ts'

/* A portal in production: the built fixture, its server and a gateway in front of it. */

const CLI = join(import.meta.dir, '../../../src/cli/index.ts')

/**
 * Builds the portal on this version of the package, in a new directory every time: the production build is made
 * by another machine. The version is also in the path to the package, as for consumers with
 * `linker = "isolated"`. Returns the project directory.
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

/** The server's response as the gateway will return it. */
export interface Passing {
  status: number
  headers: Headers
  body: Buffer<ArrayBuffer>
  /** Whether the gateway compresses it. */
  isCompressed: boolean
}

export type Spoil = (path: string, answer: Passing) => void | Promise<void>

export interface Site {
  /** The site address: the gateway. */
  url: string
  /** Corrupts responses on the way. */
  spoil: Spoil | undefined
  /** What the server wrote to the log during `run`. */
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

/** What the server was asked for, in alphabetical order: `POST /api/… "body"`. */
export const requestsIn = (log: string): string[] =>
  Array.from(log.matchAll(/^\[request\] (?<line>.+)$/gmu), ({ groups }) => groups?.line ?? '').toSorted()

/** The server of the build from project directory `dir`, behind the gateway. `FIXTURE_FLAWS` says what in the
 * portal is broken or configured differently. */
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
      /* The real gateway does this to every response: compresses it itself, on top of what the build compressed, and
         leaves its own mark on it. */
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
  /** Those waiting for a log line: they check the log on every chunk the server has written. */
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
  /* A server stopped by the test itself is not an error: there is no one left to wait for it. */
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
      /* The last request is our own: its line shows that the log has been read to the end. */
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

/** A package command run from the project directory, as a person or a robot calls it; `signal` aborts it. */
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
