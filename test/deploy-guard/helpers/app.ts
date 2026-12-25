import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/* Прод-сборка фикстуры за «балансировщиком». Origin, как в проде, знает файлы только своей сборки, CDN — файлы всех.

   Вторая сборка — та же первая, но файлы переименованы, а `release-1` в тексте стал `release-2`: для браузера это новая выкатка, а
   собирать фикстуру дважды не нужно. */

const FIXTURE = join(import.meta.dir, '../fixtures/app')
/* Рантайм — Bun, как у потребителей: `bunx` взял бы Node, если он есть. */
const NUXT = ['bun', '--bun', join(import.meta.dir, '../../../node_modules/nuxt/bin/nuxt.mjs')]

const TYPES: Record<string, string> = { js: 'text/javascript', css: 'text/css' }

interface Server {
  url: string
  /** Всё, что сервер написал. */
  log: () => string
  stop: () => Promise<void>
}

export interface Upstream extends Server {
  cdnUrl: string
}

export interface App {
  url: string
  cdnUrl: string
  /** Выкатка: с этого момента origin отвечает новой сборкой, файлов прежней у него нет. */
  deploy: () => void
}

let outputDir = ''
let assetNames: string[] = []

/** Собирает фикстуру в каталог с этим именем; дальше файл тестов работает с этой сборкой. */
export async function buildFixture(name: string, env: Record<string, string> = {}): Promise<void> {
  const build = Bun.spawn([...NUXT, 'build'], {
    cwd: FIXTURE,
    env: { ...process.env, NODE_ENV: 'production', FIXTURE_BUILD: name, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const output = await Promise.all([new Response(build.stdout).text(), new Response(build.stderr).text()])
  if ((await build.exited) !== 0) {
    throw new Error(`фикстура не собралась:\n${output.join('\n')}`)
  }
  outputDir = join(FIXTURE, '.output', name)
  assetNames = readdirSync(join(outputDir, 'public/_nuxt')).filter((file) => /\.(?:js|css)$/.test(file))
}

/** Чанки сборки: они лежат прямо в `_nuxt`. */
export function assets(): readonly string[] {
  return assetNames
}

export function readAsset(name: string): string {
  return readFileSync(join(outputDir, 'public/_nuxt', name), 'utf8')
}

/** Имя файла сборки, в котором есть `text`: хеши меняются от сборки к сборке. */
export function assetWith(text: string, extension = '.js'): string {
  const name = assetNames.find((file) => file.endsWith(extension) && readAsset(file).includes(text))
  if (name === undefined) {
    throw new Error(`в сборке фикстуры нет файла ${extension} с текстом «${text}»`)
  }
  return name
}

function toRelease2(text: string): string {
  return assetNames
    .reduce((result, name) => result.replaceAll(name, `v2-${name}`), text)
    .replaceAll('release-1', 'release-2')
}

function startCdn() {
  return Bun.serve({
    port: 0,
    fetch(request) {
      const name = new URL(request.url).pathname.split('/').at(-1) ?? ''
      const original = name.replace(/^v[12]-/, '')
      const headers = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=31536000, immutable' }
      if (!assetNames.includes(original)) {
        /* Так S3 без права на список отвечает на отсутствующий файл. */
        return new Response('AccessDenied', { status: 403, headers })
      }
      const text = readAsset(original)
      return new Response(name.startsWith('v2-') ? toRelease2(text) : text, {
        headers: { ...headers, 'content-type': TYPES[name.split('.').at(-1) ?? ''] ?? 'text/plain' },
      })
    },
  })
}

async function start(command: string[], cwd: string, env: Record<string, string>): Promise<Server> {
  const server = Bun.spawn(command, {
    cwd,
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let log = ''
  for (const stream of [server.stdout, server.stderr]) {
    void stream.pipeThrough(new TextDecoderStream()).pipeTo(
      new WritableStream({
        write(text) {
          log += text
        },
      }),
    )
  }
  /* From the output, not probed in advance: a probed port could go to a neighbour started at the same moment, and the test would talk to it. */
  const port = () => /(?:Listening on|Ready in).*:(?<port>\d+)/u.exec(log)?.groups?.port
  await until(() => port() !== undefined, 'сервер фикстуры не начал слушать', 30_000)
  const url = `http://127.0.0.1:${port()}`
  await until(
    async () => (await fetch(`${url}/api/plain`).catch(() => undefined))?.ok === true,
    'сервер фикстуры не ответил',
    30_000,
  )
  return {
    url,
    log: () => log,
    async stop() {
      server.kill()
      await server.exited
    },
  }
}

/** Сервер собранной фикстуры. `withCdn` — адреса ассетов ведут на CDN, как в проде с `NUXT_APP_CDN_URL`. */
export async function startUpstream(withCdn: boolean, env: Record<string, string> = {}): Promise<Upstream> {
  const cdn = startCdn()
  const cdnUrl = `http://127.0.0.1:${cdn.port}`
  const server = await start(['bun', 'server/index.mjs'], outputDir, {
    NODE_ENV: 'production',
    ...(withCdn ? { NUXT_APP_CDN_URL: cdnUrl } : {}),
    ...env,
  })
  return {
    ...server,
    cdnUrl,
    async stop() {
      await Promise.all([server.stop(), cdn.stop(true)])
    },
  }
}

/** `nuxt dev` фикстуры. */
export async function startDev(env: Record<string, string>): Promise<Server> {
  /* It does not take port 0. When the port is busy, it moves to the next one and says so. */
  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = probe
  await probe.stop(true)
  return start([...NUXT, 'dev'], FIXTURE, {
    NODE_ENV: 'development',
    FIXTURE_BUILD: 'dev',
    PORT: String(port),
    ...env,
  })
}

/**
 * Своё приложение на тест: выкатка одного сценария не видна другим. Файл прежней сборки после неё просят у сервера под именем
 * `v1-<имя>`: в образе такого нет, как и настоящего.
 *
 * Адрес документа задаёт и поведение сервера: `?delay=500` — отвечает не сразу, `?stall` — в начале <body> стоит скрипт, который не придёт
 * никогда: разбор страницы стоит, а entry уже загружен.
 */
export function openApp(upstream: Upstream): App & { stop: () => Promise<void> } {
  let release = 1
  const front = Bun.serve({
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/stall.js') {
        return Promise.withResolvers<Response>().promise
      }
      await Bun.sleep(Number(url.searchParams.get('delay') ?? 0))
      const asset = /^\/_nuxt\/(?<name>[^/]+)$/.exec(url.pathname)?.groups?.name
      const isOld = asset !== undefined && release === 2 && !asset.startsWith('v2-')
      let path = url.pathname
      if (asset !== undefined && release === 2) {
        path = isOld ? `/_nuxt/v1-${asset}` : `/_nuxt/${asset.slice(3)}`
      }
      const response = await fetch(`${upstream.url}${path}${url.search}`, {
        headers: request.headers,
        redirect: 'manual',
      })
      const stalled = url.searchParams.has('stall') && !url.searchParams.has('sdg-retry')
      if ((release === 1 && !stalled) || isOld) {
        return response
      }
      const text = await response.text()
      const headers = new Headers(response.headers)
      /* Тело `fetch` уже распаковал. */
      headers.delete('content-encoding')
      headers.delete('content-length')
      return new Response(
        stalled ? text.replace('<body>', '<body><script src="/stall.js"></script>') : toRelease2(text),
        {
          status: response.status,
          headers,
        },
      )
    },
  })
  return {
    url: `http://127.0.0.1:${front.port}`,
    cdnUrl: upstream.cdnUrl,
    deploy() {
      release = 2
    },
    stop: () => front.stop(true),
  }
}

/** Ждёт, пока условие не выполнится. */
export async function until(
  condition: () => boolean | Promise<boolean>,
  message: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(message)
    }
    await Bun.sleep(25)
  }
}
