import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import postgres from 'postgres'

import { stackAddress } from '../../src/test/stack/address.ts'
import { defineTestStack } from '../../src/test/stack/index.ts'
import { freePort, runCli, type Running, startCli } from './helpers/process.ts'

/* Настоящий проект на Nuxt с пакетом: сборка, миграции drizzle в Postgres дорожки, сервер, прелоад и остановка. */

const REPO = join(import.meta.dirname, '../..')
const REAL_TOKEN = 'real-token-must-not-leak'

const saved = { cwd: process.cwd(), dbBase: process.env.HOSTSTACK_DB_BASE }
const dbBase = `${saved.dbBase ?? 'nuxt_stack'}_nuxt`
const root = mkdtempSync(join(tmpdir(), 'test-stack-nuxt-'))
let env: Record<string, string>
let server: Running

beforeAll(async () => {
  cpSync(join(import.meta.dirname, 'fixtures/app'), root, { recursive: true })
  mkdirSync(join(root, 'node_modules/@mttzzz'), { recursive: true })
  symlinkSync(REPO, join(root, 'node_modules/@mttzzz/nuxt-stack'))
  for (const name of readdirSync(join(REPO, 'node_modules'))) {
    if (name !== '@mttzzz') symlinkSync(join(REPO, 'node_modules', name), join(root, 'node_modules', name))
  }
  env = { HOSTSTACK_DB_BASE: dbBase, FIXTURE_PORT: String(await freePort()), NUXT_API_TOKEN: REAL_TOKEN }
  server = startCli(root, ['test:server'], env)
  await server.printed('preview ready on')
}, 120_000)

afterAll(async () => {
  process.chdir(saved.cwd)
  if (saved.dbBase === undefined) delete process.env.HOSTSTACK_DB_BASE
  else process.env.HOSTSTACK_DB_BASE = saved.dbBase
  await runCli(root, ['test:down'], env)
  rmSync(root, { recursive: true, force: true })
  const sql = postgres(stackAddress(0, '').postgresUrlFor('postgres'), { max: 1, onnotice: () => {} })
  await sql.unsafe(`drop database if exists "${dbBase}_w1" with (force)`)
  await sql.end()
})

describe('nuxt-stack test:server на проекте Nuxt', () => {
  it('сервер отвечает данными из накатанной базы и тестовыми значениями вместо настоящих', async () => {
    const response = await fetch(`http://127.0.0.1:${env.FIXTURE_PORT}/api/orders`)
    expect(await response.json()).toEqual({ orders: [{ title: 'первый' }], apiToken: 'dummy' })
  })

  it('настоящего секрета из окружения нет ни в одном файле сборки', async () => {
    const files = readdirSync(join(root, '.output'), { recursive: true, withFileTypes: true }).filter((entry) =>
      entry.isFile(),
    )
    expect(files.length).toBeGreaterThan(5)
    const texts = await Promise.all(files.map(({ parentPath, name }) => Bun.file(join(parentPath, name)).text()))
    expect(texts.filter((text) => text.includes(REAL_TOKEN))).toEqual([])
  })

  it('прелоад узнаёт сборку по подписи, а после пересборки мимо стенда — отказывается', async () => {
    process.env.HOSTSTACK_DB_BASE = dbBase
    process.chdir(root)
    const stack = defineTestStack({ port: Number(env.FIXTURE_PORT), dbBase: '', migrate: ['true'] })
    await stack.assertReady()

    const manifest = Bun.file('.output/public/_nuxt/builds/latest.json')
    const original = await manifest.text()
    /* В тестовом режиме Nuxt дал бы всем сборкам один идентификатор, и сервер прошлой сборки сошёл бы за нынешний. */
    expect(original).not.toContain('"id":"test"')
    await manifest.write('{ "id": "another" }')
    await expect(stack.assertReady()).rejects.toThrow('отвечает чужая сборка')
    await manifest.write(original)
  })

  it('test:down даёт серверу закрыть пул и выйти самому', async () => {
    const { code } = await runCli(root, ['test:down'], env)
    expect(code).toBe(0)
    expect(await server.exited).toBe(0)
    expect(server.output()).toContain('выключился за')
  })
})
