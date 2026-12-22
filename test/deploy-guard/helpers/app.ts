import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/* Прод-сборка фикстуры за «балансировщиком». Origin, как в проде, знает файлы только своей сборки, CDN — файлы всех.

   Вторая сборка — та же первая, но файлы переименованы, а `release-1` в тексте стал `release-2`: для браузера это новая выкатка, а
   собирать фикстуру дважды не нужно. */

const FIXTURE = join(import.meta.dir, '../fixtures/app')
const ASSETS = join(FIXTURE, '.output/public/_nuxt')

const TYPES: Record<string, string> = { js: 'text/javascript', css: 'text/css' }

export interface Upstream {
  url: string
  cdnUrl: string
  stop: () => Promise<void>
}

export interface App {
  url: string
  cdnUrl: string
  /** Выкатка: с этого момента origin отвечает новой сборкой, файлов прежней у него нет. */
  deploy: () => void
}

let assetNames: string[] = []

export async function buildFixture(): Promise<void> {
  const build = Bun.spawn(['bunx', 'nuxt', 'build'], {
    cwd: FIXTURE,
    env: { ...process.env, NODE_ENV: 'production' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const output = await Promise.all([new Response(build.stdout).text(), new Response(build.stderr).text()])
  if ((await build.exited) !== 0) {
    throw new Error(`фикстура не собралась:\n${output.join('\n')}`)
  }
  assetNames = readdirSync(ASSETS).filter((name) => name.includes('.'))
}

/** Имя файла сборки, в котором есть `text`: хеши меняются от сборки к сборке. */
export function assetWith(text: string, extension = '.js'): string {
  const name = assetNames.find(
    (file) => file.endsWith(extension) && readFileSync(join(ASSETS, file), 'utf8').includes(text),
  )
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
      const original = name.replace(/^v2-/, '')
      const headers = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=31536000, immutable' }
      if (!assetNames.includes(original)) {
        /* Так S3 без права на список отвечает на отсутствующий файл. */
        return new Response('AccessDenied', { status: 403, headers })
      }
      const text = readFileSync(join(ASSETS, original), 'utf8')
      return new Response(name === original ? text : toRelease2(text), {
        headers: { ...headers, 'content-type': TYPES[name.split('.').at(-1) ?? ''] ?? 'text/plain' },
      })
    },
  })
}

/** Сервер фикстуры. `withCdn` — адреса ассетов ведут на CDN, как в проде с `NUXT_APP_CDN_URL`. */
export async function startUpstream(withCdn: boolean): Promise<Upstream> {
  const cdn = startCdn()
  const cdnUrl = `http://127.0.0.1:${cdn.port}`
  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = probe
  await probe.stop(true)
  const server = Bun.spawn(['bun', '.output/server/index.mjs'], {
    cwd: FIXTURE,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      ...(withCdn ? { NUXT_APP_CDN_URL: cdnUrl } : {}),
    },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const url = `http://127.0.0.1:${port}`
  await until(
    async () => (await fetch(`${url}/api/plain`).catch(() => undefined))?.ok === true,
    'сервер фикстуры не ответил',
  )
  return {
    url,
    cdnUrl,
    async stop() {
      server.kill()
      await server.exited
      await cdn.stop(true)
    },
  }
}

/**
 * Своё приложение на тест: выкатка одного сценария не видна другим.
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
      let path = url.pathname
      if (asset !== undefined && release === 2) {
        path = asset.startsWith('v2-') ? `/_nuxt/${asset.slice(3)}` : '/_nuxt/gone.js'
      }
      const response = await fetch(`${upstream.url}${path}${url.search}`, {
        headers: request.headers,
        redirect: 'manual',
      })
      const stalled = url.searchParams.has('stall') && !url.searchParams.has('sdg-retry')
      if (release === 1 && !stalled) {
        return response
      }
      const text = await response.text()
      const headers = new Headers(response.headers)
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
  // oxlint-disable-next-line no-await-in-loop -- опрос по определению последовательный
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(message)
    }
    // oxlint-disable-next-line no-await-in-loop
    await Bun.sleep(25)
  }
}
