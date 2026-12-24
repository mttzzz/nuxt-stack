import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cp, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { FACTORY_ICON_SCAN } from '../../src/defaults/setup.ts'
import {
  buildFixture,
  type FixtureOptions,
  installFixture,
  removeFixture,
  type RunningServer,
  startServer,
} from '../server/helpers/fixture.ts'

/* Проект без единой заводской настройки и тот же проект со своими: каждая проверяется на собранном сервере и его выводе. */

const BUILD_TIMEOUT_MS = 120_000
const FIXTURES = join(import.meta.dirname, 'fixtures')

const directories: string[] = []
const servers: RunningServer[] = []

/* `files` — то, что проект держит сверх общей фикстуры. */
async function build(
  options: FixtureOptions,
  files: Record<string, string> = {},
): Promise<{ dir: string; output: string }> {
  const dir = await installFixture([], { fixture: join(FIXTURES, 'app'), extra: ['@nuxt/kit'] })
  directories.push(dir)
  await cp(join(FIXTURES, 'icon'), join(dir, 'node_modules', '@nuxt', 'icon'), { recursive: true })
  await Promise.all(Object.entries(files).map(([file, text]) => Bun.write(join(dir, file), text)))
  return { dir, output: await buildFixture(dir, options) }
}

afterAll(async () => {
  for (const server of servers) server.kill('SIGKILL')
  await Promise.all(directories.map(removeFixture))
})

interface Built {
  dir: string
  /** Вывод сборки. */
  output: string
  server: RunningServer
}

/* В одном ли файле с меню макета лежит то, что нужно и странице входа без макета. */
async function isLayoutWhole(chunks: string): Promise<boolean> {
  const scripts = (await readdir(chunks)).filter((file) => file.endsWith('.js'))
  const texts = await Promise.all(scripts.map((file) => Bun.file(join(chunks, file)).text()))
  const brand = texts.filter((text) => text.includes('марка с '))
  expect(brand).toHaveLength(1)
  return brand[0]!.includes('меню из ')
}

/* Что получилось из сборки: пресет Nitro, сжатые копии статики, куски макета и опции модуля иконок. */
async function outcome({ dir, server }: Built) {
  const { preset }: { preset: string } = await Bun.file(join(dir, '.output', 'nitro.json')).json()
  const assets = join(dir, '.output', 'public', '_nuxt')
  const chunks = await readdir(assets)
  const icon: { clientBundle: { scan?: unknown } } = await Bun.file(join(dir, 'icon-options.json')).json()
  const hidden = await fetch(`${server.origin}/api/hidden`)
  return {
    preset,
    compressed: ['.br', '.gz'].filter((extension) => chunks.some((file) => file.endsWith(extension))),
    greet: await (await fetch(`${server.origin}/api/greet`)).json(),
    hidden: hidden.status,
    scan: icon.clientBundle.scan,
    layoutChunk: await isLayoutWhole(assets),
  }
}

async function start(built: { dir: string; output: string }): Promise<Built> {
  const server = await startServer(built.dir, { HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' })
  servers.push(server)
  return { ...built, server }
}

describe('проект без своих настроек', () => {
  let built: Built

  beforeAll(async () => {
    built = await start(await build({ runtime: 'node' }))
  }, BUILD_TIMEOUT_MS)

  test('пресет bun с входом пакета, сжатая статика, без автоимпорта сервера и скан иконок с .ts', async () => {
    expect(built.server.output()).toContain('[nuxt-stack]')
    expect(built.output).not.toContain("Could not resolve 'bun'")
    expect(await outcome(built)).toEqual({
      preset: 'bun',
      compressed: ['.br', '.gz'],
      greet: { greet: 'undefined', env: 'object' },
      hidden: 200,
      scan: FACTORY_ICON_SCAN,
      layoutChunk: false,
    })
  })
})

describe('проект со своими настройками', () => {
  test(
    'каждая главнее: пресет из nitro.config.ts, массивы дополняются, свой скан не склеивается с заводским',
    async () => {
      const scan = { globInclude: ['app/**/*.vue'] }
      const built = await start(
        await build(
          {
            server: false,
            runtime: 'node',
            config: {
              nitro: { imports: { autoImport: true }, compressPublicAssets: false, ignore: ['api/hidden.get.ts'] },
              icon: { clientBundle: { scan } },
              experimental: { layoutChunk: true },
            },
          },
          { 'nitro.config.ts': "export default { preset: 'node-server' }\n" },
        ),
      )

      /* Сборка прошла — `modules/**` пакета добавлен к своему `ignore`, а не заменён им. */
      expect(await outcome(built)).toEqual({
        preset: 'node-server',
        compressed: [],
        greet: { greet: 'function', env: 'object' },
        hidden: 404,
        scan,
        layoutChunk: true,
      })
    },
    BUILD_TIMEOUT_MS,
  )
})
