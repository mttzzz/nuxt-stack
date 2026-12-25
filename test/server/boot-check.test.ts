import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { type FakeSentry, startFakeSentry } from '../sentry/helpers/fake-sentry.ts'
import { startDev } from './helpers/fixture.ts'

/* `stack.requiredEnv` in a consumer's production build. Its database module, as in the projects,
   when it has no address, throws as early as import. */

setDefaultTimeout(60_000)

const BUILD_TIMEOUT_MS = 300_000
const FIXTURE = join(import.meta.dir, 'fixtures/boot')
const POSTGRES_URL = 'postgres://app:s3-cr-et@127.0.0.1:1/app'
const COMPLETE = { POSTGRES_URL, API_TOKEN: 't0k3n', MAIL_HOST: 'mail.example.com' }
const NOTHING = { POSTGRES_URL: undefined, API_TOKEN: undefined, MAIL_HOST: undefined }

type Env = Record<string, string | undefined>

let sentry: FakeSentry
const dirs: string[] = []
let server: ReturnType<typeof spawnServer> | undefined

/** The build runs as in the lane, where there are no production settings: the build itself must not be checked. */
async function build(env: Record<string, string>): Promise<string> {
  const dir = await installFixture({ fixture: FIXTURE })
  dirs.push(dir)
  await buildFixture(dir, { POSTGRES_URL, SENTRY_DISABLED: '0', ...env })
  return dir
}

beforeAll(() => {
  sentry = startFakeSentry()
})
afterEach(() => {
  /* A failed test may have left the server running. */
  server?.kill('SIGKILL')
  server = undefined
  sentry.takeEvents()
})
afterAll(async () => {
  await Promise.all([sentry.stop(), ...dirs.map(removeFixture)])
})

/** Starts the build in a pod. A failure is the exit code and the log; `undefined`: the server began listening, whatever entry it has. */
async function start(dir: string, env: Env): Promise<{ code: number; log: string } | undefined> {
  const log = Bun.file(join(dir, `stderr-${crypto.randomUUID()}.log`))
  server = spawnServer(dir, env, log)
  let output = ''
  for await (const chunk of server.stdout.pipeThrough(new TextDecoderStream())) {
    output += chunk
    if (output.includes('Listening on')) return undefined
  }
  return { code: await server.exited, log: await log.text() }
}

const errorsOf = () =>
  sentry.takeEvents().map(({ exception }) => exception?.values.map(({ type, value }) => `${type}: ${value}`))

describe('проект с Sentry', () => {
  let dir: string
  beforeAll(async () => {
    dir = await build({ FIXTURE_DSN: sentry.dsn })
  }, BUILD_TIMEOUT_MS)

  test.each<[string, Env, string]>([
    ['ничего', NOTHING, 'POSTGRES_URL, API_TOKEN, MAIL_HOST'],
    ['одной', { ...COMPLETE, API_TOKEN: undefined }, 'API_TOKEN'],
    ['пустая — всё равно что нет', { ...COMPLETE, API_TOKEN: '', MAIL_HOST: ' ' }, 'API_TOKEN, MAIL_HOST'],
    ['и `NODE_ENV`', { ...NOTHING, NODE_ENV: undefined }, 'NODE_ENV=production, POSTGRES_URL, API_TOKEN, MAIL_HOST'],
    ['`NODE_ENV` не тот', { ...COMPLETE, NODE_ENV: 'development' }, 'NODE_ENV=production'],
  ])('не хватает: %s — не стартует, а журнал и одно событие называют всё сразу', async (_name, env, names) => {
    const refusal = await start(dir, env)

    const text = `сервер не стартует, в окружении нет: ${names}`
    expect(refusal?.code).toBeGreaterThan(0)
    expect(refusal?.log.trim().split('\n')).toEqual([expect.stringContaining(`${text}\\n`)])
    expect(errorsOf()).toEqual([[`Error: [nuxt-stack] ${text}`]])
  })

  test('значений в отказе нет: ни верных, ни негодных', async () => {
    const seen = sentry.envelopes.length
    const refusal = await start(dir, { ...COMPLETE, NODE_ENV: 'st4ging', MAIL_HOST: '' })

    expect(refusal?.log).toContain('MAIL_HOST')
    expect(refusal?.log + sentry.envelopes.slice(seen).join('\n')).not.toMatch(/s3-cr-et|t0k3n|st4ging/u)
  })

  test('всё на месте — стартует и отвечает', async () => {
    server = spawnServer(dir, COMPLETE)
    const response = await fetch(`${await listeningUrl(server)}/api/health`)

    expect(await response.json()).toEqual({ status: 'ok', max: 10 })
  })

  test('Sentry выключен настройкой — отказ всё равно в журнале', async () => {
    expect((await start(dir, { ...NOTHING, SENTRY_DISABLED: '1' }))?.log).toContain(
      'POSTGRES_URL, API_TOKEN, MAIL_HOST',
    )
    expect(errorsOf()).toEqual([])
  })

  test.each<[string, Env]>([
    ['сервер тестов', { NUXT_TEST_MODE: '1' }],
    ['NODE_ENV=test', { NODE_ENV: 'test' }],
    ['дорожка', { HOSTSTACK_DB_BASE: 'my_app' }],
    ['сборка запущена руками, вне кластера', { KUBERNETES_SERVICE_HOST: undefined }],
  ])('не выкатка — не проверяется: %s', async (_name, env) => {
    expect(await start(dir, { ...NOTHING, POSTGRES_URL, ...env })).toBeUndefined()
  })

  test('прод вне кластера — проверяется', async () => {
    const env = { ...NOTHING, KUBERNETES_SERVICE_HOST: undefined, SENTRY_DISABLED: '0' }
    expect((await start(dir, env))?.log).toContain('POSTGRES_URL, API_TOKEN, MAIL_HOST')
  })
})

describe('проект без Sentry и со своим входом сервера', () => {
  let dir: string
  beforeAll(async () => {
    dir = await build({})
  }, BUILD_TIMEOUT_MS)

  test('не стартует и называет всё сразу', async () => {
    const refusal = await start(dir, NOTHING)

    expect(refusal?.code).toBeGreaterThan(0)
    expect(refusal?.log).toContain('в окружении нет: POSTGRES_URL, API_TOKEN, MAIL_HOST')
  })

  test('всё на месте — стартует', async () => {
    expect(await start(dir, COMPLETE)).toBeUndefined()
  })
})

test(
  'в dev не проверяется',
  async () => {
    const dir = await installFixture({ fixture: FIXTURE })
    dirs.push(dir)
    const dev = await startDev(dir, { env: { POSTGRES_URL, SENTRY_DISABLED: '0' } })
    const response = await fetch(`${dev.origin}/api/health`)
    dev.kill('SIGKILL')

    expect(await response.json()).toMatchObject({ status: 'ok' })
  },
  BUILD_TIMEOUT_MS,
)
