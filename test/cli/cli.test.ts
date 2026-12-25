import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createStorage, storageConfigFromEnv } from '../../src/storage/index.ts'

const SRC = join(import.meta.dirname, '../../src')
const root = mkdtempSync(join(tmpdir(), 'cli-'))
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function run(cli: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  /* Without the flag Bun would download a missing package itself, and an extra import would go unnoticed. */
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--no-install', cli, ...args], {
    cwd,
    env,
    encoding: 'utf8',
  })
  return { status, output: `${stdout}${stderr}` }
}

describe('nuxt-stack', () => {
  it('без команды и с опечаткой — код 1 и список команд', () => {
    for (const args of [[], ['test:sever']]) {
      const { status, output } = run(join(SRC, 'cli/index.ts'), args, root)
      expect(status).toBe(1)
      expect(output).toContain('nuxt-stack test:server')
    }
  })

  /* The pin check runs in CI on a schedule: the package checkout and Bun are there, but nobody installs dependencies. */
  it('deps-freshness работает из чекаута пакета без node_modules', () => {
    cpSync(SRC, join(root, 'checkout/src'), { recursive: true })
    const { status, output } = run(join(root, 'checkout/src/cli/index.ts'), ['deps-freshness'], root)
    expect(status).toBe(1)
    expect(output).toContain('nuxt-stack deps-freshness: не проверено:\nbun: ')
    expect(output).toContain('пин «bun» переехал или сменил форму')
  })

  /* `typecheck` and the hook call them in every project, but not every project has Postgres or Playwright. */
  it.each([
    ['check', 'package.json'],
    ['prepare', 'nuxt prepare упал с кодом'],
  ])('%s не требует необязательных зависимостей пакета', (command, says) => {
    cpSync(SRC, join(root, 'checkout/src'), { recursive: true })
    const { status, output } = run(join(root, 'checkout/src/cli/index.ts'), [command], root)
    expect(output).toContain(says)
    expect(status).toBe(1)
  })
})

const publish = (cwd: string, env: Record<string, string>) =>
  run(join(SRC, 'cli/index.ts'), ['publish-assets'], cwd, env)

describe('nuxt-stack publish-assets', () => {
  const env: Record<string, string> = JSON.parse(process.env.HOSTSTACK_SERVER_ENV_JSON ?? '{}')
  const name = `cli-${crypto.randomUUID()}.js`

  it('заливает чанки из каталога сборки в бакет', async () => {
    const output = join(root, 'published')
    mkdirSync(join(output, 'public/_nuxt'), { recursive: true })
    writeFileSync(join(output, 'public/_nuxt', name), 'export {}')

    const result = publish(output, env)
    const storage = createStorage(() => storageConfigFromEnv(env), { acl: 'public-read' })
    const stored = await storage.head(`_nuxt/${name}`)
    await storage.delete(`_nuxt/${name}`)

    expect(result).toMatchObject({ status: 0, output: expect.stringContaining('файлов 1') })
    expect(stored?.contentType).toStartWith('text/javascript')
  })

  it('чанков нет — отказ: запущено не из каталога сборки, и выкатка отдала бы HTML без чанков', () => {
    const empty = join(root, 'empty')
    mkdirSync(join(empty, 'public'), { recursive: true })
    expect(publish(empty, env)).toMatchObject({ status: 1, output: expect.stringContaining('нет ни одного чанка') })
  })

  it('бакет не задан — пропуск без ошибки', () => {
    expect(publish(root, {})).toMatchObject({ status: 0, output: expect.stringContaining('пропуск') })
  })
})
