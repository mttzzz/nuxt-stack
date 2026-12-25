import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import postgres from 'postgres'

import { stackAddress } from '../../src/test/stack/address.ts'
import { defineTestStack } from '../../src/test/stack/index.ts'
import { freePort, runCli, type Running, startBun } from './helpers/process.ts'

/* A real Nuxt project with the package: the run's preload starts the stand (build, drizzle migrations into the lane's Postgres, server). */

const REPO = join(import.meta.dirname, '../..')
const REAL_TOKEN = 'real-token-must-not-leak'

const saved = { cwd: process.cwd(), dbBase: process.env.HOSTSTACK_DB_BASE }
const dbBase = `${saved.dbBase ?? 'nuxt_stack'}_nuxt`
const root = mkdtempSync(join(tmpdir(), 'test-stack-nuxt-'))
let env: Record<string, string>
let run: Running

beforeAll(async () => {
  cpSync(join(import.meta.dirname, 'fixtures/app'), root, { recursive: true })
  mkdirSync(join(root, 'node_modules/@mttzzz'), { recursive: true })
  symlinkSync(REPO, join(root, 'node_modules/@mttzzz/nuxt-stack'))
  for (const name of readdirSync(join(REPO, 'node_modules'))) {
    if (name !== '@mttzzz') symlinkSync(join(REPO, 'node_modules', name), join(root, 'node_modules', name))
  }
  env = { HOSTSTACK_DB_BASE: dbBase, FIXTURE_PORT: String(await freePort()), NUXT_API_TOKEN: REAL_TOKEN }
  run = startBun(root, ['test', '--preload', './test/preload.ts', '--timeout', '60000', './test/orders.ts'], env)
  await run.printed('стенд отвечает')
}, 120_000)

afterAll(async () => {
  process.chdir(saved.cwd)
  if (saved.dbBase === undefined) delete process.env.HOSTSTACK_DB_BASE
  else process.env.HOSTSTACK_DB_BASE = saved.dbBase
  run.kill('SIGKILL')
  await runCli(root, ['test:down'], env)
  rmSync(root, { recursive: true, force: true })
  const sql = postgres(stackAddress(0, '').postgresUrlFor('postgres'), { max: 1, onnotice: () => {} })
  await sql.unsafe(`drop database if exists "${dbBase}_w1" with (force)`)
  await sql.end()
})

describe('стенд проекта Nuxt', () => {
  it('настоящего секрета из окружения нет ни в одном файле сборки', async () => {
    const files = readdirSync(join(root, '.output'), { recursive: true, withFileTypes: true }).filter((entry) =>
      entry.isFile(),
    )
    expect(files.length).toBeGreaterThan(5)
    const texts = await Promise.all(files.map(({ parentPath, name }) => Bun.file(join(parentPath, name)).text()))
    expect(texts.filter((text) => text.includes(REAL_TOKEN))).toEqual([])
  })

  it('второй прогон узнаёт сборку по подписи, а после пересборки мимо стенда — отказывается', async () => {
    process.env.HOSTSTACK_DB_BASE = dbBase
    process.chdir(root)
    const migrate = ['bun', 'scripts/migrate.ts'] as const
    const stack = defineTestStack({ port: Number(env.FIXTURE_PORT), dbBase: '', migrate })
    await stack.assertReady()

    const manifest = Bun.file('.output/public/_nuxt/builds/latest.json')
    const original = await manifest.text()
    /* In test mode Nuxt would give all builds the same ID, and a server from a previous build would pass for the current one. */
    expect(original).not.toContain('"id":"test"')
    await manifest.write('{ "id": "another" }')
    await expect(stack.assertReady()).rejects.toThrow('отвечает чужая сборка')
    await manifest.write(original)
  })

  it('test:down даёт серверу закрыть пул и выйти самому', async () => {
    writeFileSync(join(root, '.tmp/finish'), '')
    expect(await run.exited).toBe(0)
    const { code } = await runCli(root, ['test:down'], env)
    expect(code).toBe(0)
    expect(readFileSync(join(root, '.tmp/test-stack/server.log'), 'utf8')).toContain('выключился за')
  })
})
