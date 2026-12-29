import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import postgres from 'postgres'

import { applyEnvTestFallback, readEnvTest } from '../../src/test/env.ts'
import { pastPooler, stackAddress } from '../../src/test/stack/address.ts'
import { ensureDatabase } from '../../src/test/stack/database.ts'

const saved = { ...process.env }
const cwd = process.cwd()
const root = mkdtempSync(join(tmpdir(), 'env-'))

afterEach(() => {
  process.chdir(cwd)
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('.env.test', () => {
  it('читает пары, пропуская комментарии и строки без «=»', () => {
    writeFileSync(join(root, '.env.test'), '# NUXT_OFF=1\n\nNUXT_URL=https://example.com/?a=b\n NUXT_EMPTY= \nмусор\n')
    expect(readEnvTest(root)).toEqual({ NUXT_URL: 'https://example.com/?a=b', NUXT_EMPTY: '' })
    expect(readEnvTest(join(root, 'нет'))).toEqual({})
  })

  it('в прелоаде уступает окружению: адреса дорожки важнее запасных из файла', () => {
    writeFileSync(join(root, '.env.test'), 'NUXT_REDIS_HOST=127.0.0.1\nNUXT_ONLY_FILE=1\n')
    process.chdir(root)
    process.env.NUXT_REDIS_HOST = 'redis'
    applyEnvTestFallback()
    expect(process.env.NUXT_REDIS_HOST).toBe('redis')
    expect(process.env.NUXT_ONLY_FILE).toBe('1')
  })
})

describe('адреса стенда', () => {
  beforeEach(() => {
    for (const key of Object.keys(process.env)) if (key.startsWith('HOSTSTACK_')) delete process.env[key]
  })

  it('вне дорожки — локальные Postgres и Redis', () => {
    expect(stackAddress(3401, 'my_app_test')).toMatchObject({
      host: 'http://127.0.0.1:3401',
      dbName: 'my_app_test_w1',
      postgresUrl: 'postgresql://postgres@127.0.0.1:5432/my_app_test_w1',
      redis: { host: '127.0.0.1', port: 6379, password: '', db: 15 },
    })
  })

  it('в дорожке — её адреса и имена БД', () => {
    Object.assign(process.env, {
      HOSTSTACK_DB_BASE: 'my_app_main',
      HOSTSTACK_DB_HOST: 'db',
      HOSTSTACK_DB_PORT: '6432',
      HOSTSTACK_DB_USER: 'app',
      HOSTSTACK_DB_PASSWORD: 'p@ss/word',
      HOSTSTACK_REDIS_HOST: 'redis',
      HOSTSTACK_REDIS_DB_BASE: '0',
    })
    const address = stackAddress(3401, 'my_app_test')
    expect(address.postgresUrl).toBe('postgresql://app:p%40ss%2Fword@db:6432/my_app_main_w1')
    expect(address.postgresUrlFor('my_app_main_w92')).toEndWith('/my_app_main_w92')
    expect(address.redis).toMatchObject({ host: 'redis', db: 1 })
  })

  it('leads past the pooler of the stand by the direct variables, and leaves another server alone', () => {
    Object.assign(process.env, { HOSTSTACK_DB_HOST: 'pooler', HOSTSTACK_DB_PORT: '6432' })
    expect(stackAddress(3401, 'my_app_test').directUrl).toBe('postgresql://postgres@pooler:6432/my_app_test_w1')
    expect(pastPooler('postgresql://app:p@pooler:6432/own')).toBe('postgresql://app:p@pooler:6432/own')

    Object.assign(process.env, { HOSTSTACK_DB_DIRECT_HOST: 'db', HOSTSTACK_DB_DIRECT_PORT: '5432' })

    expect(stackAddress(3401, 'my_app_test')).toMatchObject({
      postgresUrl: 'postgresql://postgres@pooler:6432/my_app_test_w1',
      directUrl: 'postgresql://postgres@db:5432/my_app_test_w1',
    })
    expect(pastPooler('postgresql://app:p@pooler:6432/own')).toBe('postgresql://app:p@db:5432/own')
    expect(pastPooler('postgresql://app:p@elsewhere:6432/own')).toBe('postgresql://app:p@elsewhere:6432/own')
  })

  it('опечатка в числе — ошибка с именем переменной, а не порт по умолчанию', () => {
    process.env.HOSTSTACK_DB_PORT = '54x2'
    expect(() => stackAddress(3401, 'my_app_test')).toThrow('HOSTSTACK_DB_PORT=54x2')
  })
})

describe('ensureDatabase', () => {
  const { dbBase, postgresUrlFor } = stackAddress(0, 'nuxt_stack')
  const name = `${dbBase}_ensure`
  const adminUrl = postgresUrlFor('postgres')

  afterEach(async () => {
    const sql = postgres(adminUrl, { max: 1, onnotice: () => {} })
    await sql.unsafe(`drop database if exists "${name}"`)
    await sql.end()
  })

  it('создаёт БД один раз, даже когда её создают сразу несколько процессов', async () => {
    await Promise.all(Array.from({ length: 4 }, () => ensureDatabase(adminUrl, name)))
    await ensureDatabase(adminUrl, name)
    const sql = postgres(postgresUrlFor(name), { max: 1 })
    expect([...(await sql`select current_database() as name`)]).toEqual([{ name }])
    await sql.end()
  })

  it('имя, которое пришлось бы экранировать, не принимает', async () => {
    await expect(ensureDatabase(adminUrl, 'x"; drop database y')).rejects.toThrow('допустимы латиница')
  })
})
