import { cp, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = join(import.meta.dir, '../../..')
const FIXTURES = join(import.meta.dir, '../fixtures')

/* Проект вне репозитория с изолированной установкой, самой строгой из тех, что есть у потребителей: пакет лежит настоящими файлами в
   хранилище рядом со своими зависимостями, а в node_modules проекта — только то, что проект объявил сам. */
const PROJECT_DEPENDENCIES = ['nuxt', 'nitro', 'ofetch', 'vue', '@sentry/bun', '@sentry/vue']

/** `fixture` — каталог проекта. Необязательная зависимость (`@opentelemetry`) есть у пакета, только если её объявил проект: `project`.
    `missing` — чего проект не ставил вовсе, из `@sentry`. */
export async function installFixture({
  fixture = join(FIXTURES, 'app'),
  project = [] as string[],
  missing = [] as string[],
} = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-fixture-'))
  const modules = join(dir, 'node_modules')
  const store = join(modules, '.bun/nuxt-stack/node_modules')
  const own = join(store, '@mttzzz/nuxt-stack')
  await Promise.all(
    [own, join(modules, '@mttzzz'), join(modules, '@sentry'), join(store, '@sentry')].map((path) =>
      mkdir(path, { recursive: true }),
    ),
  )
  const installed = await readdir(join(REPO, 'node_modules'))
  const visible = installed.filter((name) => !name.startsWith('.') && name !== '@mttzzz' && name !== '@sentry')
  const sentry = (await readdir(join(REPO, 'node_modules/@sentry'))).map((name) => `@sentry/${name}`)
  const isInstalled = (name: string): boolean => !missing.includes(name)
  await Promise.all([
    cp(fixture, dir, { recursive: true }),
    cp(join(FIXTURES, 'native-lib'), join(modules, 'native-lib'), { recursive: true }),
    cp(join(REPO, 'package.json'), join(own, 'package.json')),
    cp(join(REPO, 'src'), join(own, 'src'), { recursive: true }),
    symlink(own, join(modules, '@mttzzz/nuxt-stack')),
    ...[...PROJECT_DEPENDENCIES, ...project]
      .filter(isInstalled)
      .map((name) => symlink(join(REPO, 'node_modules', name), join(modules, name))),
    ...[...visible, ...sentry.filter(isInstalled)]
      .filter((name) => name !== '@opentelemetry' || project.includes(name))
      .map((name) => symlink(join(REPO, 'node_modules', name), join(store, name))),
  ])
  return dir
}

export const removeFixture = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true })

/** `nuxt build` так, как его запускает потребитель; упавшая сборка — исключение с её выводом. */
export async function buildFixture(dir: string, env: Record<string, string>): Promise<void> {
  const build = Bun.spawn(['bun', '--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'build'], {
    cwd: dir,
    env: { ...process.env, NODE_ENV: 'production', NUXT_TELEMETRY_DISABLED: '1', ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(build.stdout),
    Bun.readableStreamToText(build.stderr),
    build.exited,
  ])
  if (code !== 0) throw new Error(`фикстура не собралась (код ${code}):\n${stdout}\n${stderr}`)
}

/** Собранный сервер. `NODE_ENV=production` задаёт образ потребителя, `KUBERNETES_SERVICE_HOST` — кластер: без них Sentry молчит. `stderr` — файл, если тест читает журнал. */
export function spawnServer(
  dir: string,
  env: Record<string, string | undefined>,
  stderr: Bun.BunFile | 'inherit' = 'inherit',
) {
  return Bun.spawn(['bun', '.output/server/index.mjs'], {
    cwd: dir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      KUBERNETES_SERVICE_HOST: '10.0.0.1',
      HOSTSTACK_DB_BASE: undefined,
      PORT: '0',
      ...env,
    },
    stdout: 'pipe',
    stderr,
  })
}

/** Адрес сервера из строки готовности. */
/** The address a server started with `PORT=0` chose itself: a port probed in advance may go to a neighbour started at the same moment. */
export async function listeningUrl(server: Pick<ReturnType<typeof spawnServer>, 'stdout'>): Promise<string> {
  let output = ''
  for await (const chunk of server.stdout.pipeThrough(new TextDecoderStream())) {
    output += chunk
    const port = /Listening on:? \S+:(?<port>\d+)/u.exec(output)?.groups?.port
    if (port !== undefined) return `http://127.0.0.1:${port}`
  }
  throw new Error(`сервер вышел, не начав слушать:\n${output}`)
}
