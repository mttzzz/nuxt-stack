import { cp, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { HeadersOptions, ServerOptions } from '../../../src/server/types.ts'

const REPO = join(import.meta.dirname, '..', '..', '..')
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'app')

/* Проект вне репозитория с изолированной установкой (`linker = "isolated"`), самой строгой из тех, что есть у потребителей: пакет
   лежит настоящими файлами в хранилище рядом со своими зависимостями, а в node_modules проекта — ссылка на него и только то, что
   проект объявил сам. `without` — зависимость, которой у пакета нет: импорт её из пакета не резолвится. `extra` — что проект объявил
   сверх `nuxt`, `nitro` и `vue`. */
export async function installFixture(
  without: readonly string[] = [],
  { fixture = FIXTURE, extra = [] as readonly string[] } = {},
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-server-'))
  await cp(fixture, dir, { recursive: true })
  const store = join(dir, 'node_modules', '.bun', 'nuxt-stack', 'node_modules')
  const own = join(store, '@mttzzz', 'nuxt-stack')
  const project = ['nuxt', 'nitro', 'vue', ...extra]
  await Promise.all(
    [own, join(dir, 'node_modules', '@mttzzz'), ...project.map((name) => join(dir, 'node_modules', name, '..'))].map(
      (path) => mkdir(path, { recursive: true }),
    ),
  )
  const installed = await readdir(join(REPO, 'node_modules'))
  await Promise.all([
    cp(join(REPO, 'package.json'), join(own, 'package.json')),
    cp(join(REPO, 'src'), join(own, 'src'), { recursive: true }),
    symlink(own, join(dir, 'node_modules', '@mttzzz', 'nuxt-stack')),
    ...project.map((name) => symlink(join(REPO, 'node_modules', name), join(dir, 'node_modules', name))),
    ...installed
      .filter((name) => name !== '@mttzzz' && !name.startsWith('.') && !without.includes(name))
      .map((name) => symlink(join(REPO, 'node_modules', name), join(store, name))),
  ])
  return dir
}

export const removeFixture = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true })

export interface FixtureOptions {
  /** `stack.server` проекта. */
  server?: ServerOptions | false
  /** `stack.headers` проекта. */
  headers?: HeadersOptions
  /** Его настройки Nitro. */
  nitro?: Record<string, unknown>
  /** Всё остальное из `nuxt.config.ts`, что понимает фикстура. */
  config?: Record<string, unknown>
  /** Переменные окружения сборки. */
  env?: Record<string, string>
  /** Чем собирать: под Bun Nitro выбрал бы пресет `bun` и сам, и заводской пресет пакета не был бы виден. */
  runtime?: 'node'
}

const nuxt = (command: string, runtime?: 'node'): string[] => [
  ...(runtime === 'node' ? ['node'] : ['bun', '--bun']),
  'node_modules/nuxt/bin/nuxt.mjs',
  command,
]

const environment = (
  mode: 'production' | 'development',
  options: FixtureOptions,
): Record<string, string | undefined> => ({
  ...process.env,
  NODE_ENV: mode,
  NUXT_TELEMETRY_DISABLED: '1',
  FIXTURE: JSON.stringify(options),
  ...options.env,
})

/** `nuxt build` и его вывод; упавшая сборка — исключение с ним. Без обратных кавычек: в терминале consola их снимает, а в CI
 *  оставляет. */
export async function buildFixture(dir: string, options: FixtureOptions = {}): Promise<string> {
  const build = Bun.spawn(nuxt('build', options.runtime), {
    cwd: dir,
    env: environment('production', options),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(build.stdout),
    Bun.readableStreamToText(build.stderr),
    build.exited,
  ])
  const output = `${stdout}\n${stderr}`.replaceAll('`', '')
  if (code !== 0) throw new Error(`сборка фикстуры упала (код ${String(code)}):\n${output}`)
  return output
}

export interface RunningServer {
  origin: string
  /** Всё, что сервер написал в stdout и stderr. */
  output: () => string
  /** Ждёт строку в этом выводе. */
  printed: (line: string | RegExp) => Promise<void>
  kill: (signal: 'SIGTERM' | 'SIGINT' | 'SIGKILL') => void
  exited: Promise<number>
}

/** Запускает собранный сервер так, как его запускает образ потребителя. `env` — окружение самого проекта. */
export function startServer(dir: string, env: Record<string, string> = {}): Promise<RunningServer> {
  return run(
    ['bun', '--bun', '.output/server/index.mjs'],
    dir,
    /* `localhost` в окружении не должен оторвать сервер от внешних интерфейсов. */
    { ...process.env, NODE_ENV: 'production', PORT: '0', HOST: 'localhost', NITRO_HOST: 'localhost', ...env },
    /* `Listening on:` пишет вход пресета Nitro — проект с `stack.server: false`. */
    /Listening on:? (?<url>\S+).*\n/u,
  )
}

/** `nuxt dev` на свободном порту. */
export async function startDev(dir: string, options: FixtureOptions): Promise<RunningServer> {
  const placeholder = Bun.serve({ port: 0, fetch: () => new Response() })
  await placeholder.stop(true)
  return await run(
    [...nuxt('dev'), '--host', '0.0.0.0', '--port', String(placeholder.port)],
    dir,
    environment('development', options),
    /Ready in .*(?<url>http\S+)/u,
  )
}

/** Запускает сервер и ждёт строку готовности; группа `url` в ней — его адрес. */
async function run(
  command: string[],
  cwd: string,
  env: Record<string, string | undefined>,
  ready: RegExp,
): Promise<RunningServer> {
  const child = Bun.spawn(command, { cwd, env, stdout: 'pipe', stderr: 'pipe' })
  let output = ''
  let grown = Promise.withResolvers<void>()
  const read = async (stream: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<void> => {
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
      output += chunk
      grown.resolve()
      grown = Promise.withResolvers()
    }
  }
  const finished = (async () => {
    await Promise.all([read(child.stdout), read(child.stderr)])
    return await child.exited
  })()
  const printed = async (line: string | RegExp): Promise<void> => {
    if (output.search(line) >= 0) return
    const code = await Promise.race([grown.promise, finished])
    if (code !== undefined && output.search(line) < 0) {
      throw new Error(`сервер вышел (код ${String(code)}), не написав «${String(line)}»:\n${output}`)
    }
    await printed(line)
  }

  await printed(ready)
  const url = ready.exec(output)?.groups?.url ?? ''
  return {
    origin: `http://127.0.0.1:${new URL(url).port}`,
    output: () => output,
    printed,
    kill: (signal) => {
      child.kill(signal)
    },
    exited: finished,
  }
}
