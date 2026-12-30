import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { awaitUpload, parseTargets, startUpload, type UploadManifest } from '../../src/sentry/build/sourcemaps.ts'
import { debugIdOf } from '../../src/sentry/debug-id.ts'
import { type FakeSentry, startFakeSentry } from './helpers/fake-sentry.ts'

/* The map uploader as a separate process, the way the build starts it. A successful upload is in app.test.ts. */

const UPLOADER = join(import.meta.dir, '../../src/sentry/build/upload.ts')

let sentry: FakeSentry
let dir: string

beforeAll(async () => {
  sentry = startFakeSentry()
  dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-upload-'))
})
afterAll(() => Promise.all([sentry.stop(), rm(dir, { recursive: true })]))

/** `tokens` are the variables of the environment beside the first token, `buildServer` is what the build does while the uploader is at work. */
async function upload(
  manifest: Partial<UploadManifest>,
  tokens: Record<string, string> = {},
  buildServer?: () => Promise<void>,
) {
  const file = join(dir, 'manifest.json')
  await Bun.write(
    file,
    JSON.stringify({ version: 1, org: 'example-org', project: 'my-app', dirs: [join(dir, 'client')], ...manifest }),
  )
  const child = Bun.spawn(['bun', UPLOADER, file], {
    env: { ...process.env, SENTRY_AUTH_TOKEN: 'sntrys_test', SENTRY_CLI_NO_TELEMETRY: '1', ...tokens },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  await buildServer?.()
  await child.stdin.end()
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return { output, code }
}

const DEBUG_ID = debugIdOf('entry.js')
/** `id`: as the Sentry plugin marks a chunk of the server; one of the browser has no mark. */
const writeChunk = (part = 'client', id?: string) =>
  Promise.all([
    Bun.write(
      join(dir, part, 'entry.js'),
      `${id === undefined ? '' : `e._sentryDebugIds[n]="${id}",e._sentryDebugIdIdentifier="sentry-dbid-${id}";`}console.log(1)`,
    ),
    Bun.write(join(dir, part, 'entry.js.map'), '{"version":3,"sources":["a.ts"],"names":[],"mappings":"AAAA"}'),
  ])

test('карт в сборке нет — код 1: выкатка обязана об этом предупредить', async () => {
  await Bun.write(join(dir, 'client/entry.js'), 'console.log(1)')
  const { code, output } = await upload({ url: sentry.url })

  expect(code).toBe(1)
  expect(output).toContain('карт загружено 0')
})

test('a site without scripts: the maps of the server are all there is, and nothing is missing', async () => {
  const [dirs, serverDir] = [[join(dir, 'styles')], join(dir, 'server')]
  await Bun.write(join(dir, 'styles/entry.css'), 'a{}')
  await writeChunk('server', '5b1c2a8e-3b7d-4c11-9a52-0e4f8d2b7c13')
  const { code, output } = await upload({ url: sentry.url, dirs, serverDir })
  await rm(serverDir, { recursive: true })
  /* Neither part: whatever the reason, the maps are not there. */
  const { code: nothing } = await upload({ url: sentry.url, dirs, serverDir })
  const { code: gone } = await upload({ url: sentry.url, dirs: [join(dir, 'gone')] })
  await rm(join(dir, 'styles'), { recursive: true })

  expect([code, nothing, gone]).toEqual([0, 1, 1])
  expect(output).toContain('сервер: файлов 2, карт загружено 1')
  expect(output).not.toContain('браузер')
}, 60_000)

test('Sentry недоступен — код 1, причина в журнале', async () => {
  await writeChunk()
  const { code, output } = await upload({ url: 'http://127.0.0.1:9' })

  expect(code).toBe(1)
  expect(output).toContain('ошибка: ')
}, 60_000)

describe('другие хранилища', () => {
  let other: FakeSentry
  const release = {
    name: 'r1',
    setCommits: { auto: true, ignoreMissing: true },
    deploy: { env: 'production' },
  } as const
  const target = () => ({ url: other.url, org: 'other-org', tokenFrom: 'OTHER_TOKEN', timeoutMs: 60_000 })
  const debugIdsIn = (store: FakeSentry) =>
    store.uploaded().flatMap(({ name, text }) => (name.endsWith('.map') ? [JSON.parse(text).debug_id] : []))

  beforeEach(async () => {
    await other?.stop()
    /* As a store that has no releases: maps are found by the debug id. */
    other = startFakeSentry({ token: 'other-secret', hasReleases: false })
    await writeChunk()
  })
  afterAll(() => other.stop())

  test('карты уходят и туда, со своим токеном', async () => {
    const seen = debugIdsIn(sentry).length
    const { code, output } = await upload(
      { url: sentry.url, release, targets: [target()] },
      { OTHER_TOKEN: 'other-secret' },
    )

    expect(code).toBe(0)
    expect(debugIdsIn(sentry).slice(seen)).toEqual([DEBUG_ID])
    expect(debugIdsIn(other)).toEqual([DEBUG_ID])
    expect(output).toContain(
      `${new URL(other.url).host}/other-org/my-app, релиз r1, браузер: файлов 2, карт загружено 1`,
    )
    expect(output).not.toContain('НЕ загружены')
  }, 60_000)

  test.each<[string, Record<string, string>, 'well' | 'refuse']>([
    ['чужой токен', { OTHER_TOKEN: 'wrong-secret' }, 'well'],
    ['отказ 403', { OTHER_TOKEN: 'other-secret' }, 'refuse'],
    ['переменной с токеном нет', {}, 'well'],
  ])(
    '%s — назван в журнале, код первого хранилища прежний, токенов в журнале нет',
    async (_name, tokens, mode) => {
      other.behave(mode)
      const { code, output } = await upload({ url: sentry.url, release, targets: [target()] }, tokens)

      expect(code).toBe(0)
      expect(debugIdsIn(other)).toEqual([])
      expect(output).toContain(`${new URL(other.url).host}/other-org: карты НЕ загружены`)
      expect(output).not.toMatch(/(?:other|wrong)-secret|sntrys_test/u)
    },
    60_000,
  )

  test('молчит — срок кончается, и выкатка идёт дальше; за собой ничего не оставлено', async () => {
    other.behave('silent')
    const startedAt = performance.now()
    const targets = [{ ...target(), timeoutMs: 4_000 }]
    const { code, output } = await upload({ url: sentry.url, targets }, { OTHER_TOKEN: 'other-secret' })

    expect(code).toBe(0)
    expect(performance.now() - startedAt).toBeLessThan(8_000)
    expect(output).toContain('карты НЕ загружены, нет ответа за 4 с')
    expect((await readdir(dir)).toSorted()).toEqual(['client', 'manifest.json'])
  }, 60_000)

  test('серверная часть приходит позже браузерной, и её получают все', async () => {
    const [SERVER_ID, serverDir] = ['7a2d2a8e-3b7d-4c11-9a52-0e4f8d2b7c13', join(dir, 'server')]
    const seen = debugIdsIn(sentry).length
    const { code } = await upload(
      { url: sentry.url, targets: [target()], serverDir },
      { OTHER_TOKEN: 'other-secret' },
      async () => {
        while (debugIdsIn(sentry).length === seen) await Bun.sleep(20)
        /* An uploader that does not wait would be gone by now. */
        await Bun.sleep(1000)
        await writeChunk('server', SERVER_ID)
      },
    )
    await rm(serverDir, { recursive: true })

    expect(code).toBe(0)
    expect(debugIdsIn(sentry).slice(seen)).toEqual([DEBUG_ID, SERVER_ID])
    expect(new Set(debugIdsIn(other))).toEqual(new Set([DEBUG_ID, SERVER_ID]))
  }, 60_000)

  test('первое хранилище отказало — код 1, а второе карты получило', async () => {
    const manifest = { url: 'http://127.0.0.1:9', targets: [target()] }
    const { code } = await upload(manifest, { OTHER_TOKEN: 'other-secret' })

    expect(code).toBe(1)
    expect(debugIdsIn(other)).toEqual([DEBUG_ID])
  }, 60_000)
})

describe('a build that waits', () => {
  let silent: FakeSentry
  beforeEach(async () => {
    silent = startFakeSentry()
    silent.behave('silent')
    await writeChunk()
  })
  afterEach(() => silent.stop())

  /** An uploader that is held by the store, with the copies of the files put aside. */
  async function held(name: string) {
    const file = join(dir, `${name}.json`)
    process.env.SENTRY_AUTH_TOKEN = 'sntrys_test'
    const started = startUpload(file, {
      version: 1,
      org: 'example-org',
      project: 'my-app',
      url: silent.url,
      dirs: [join(dir, 'client')],
    })
    delete process.env.SENTRY_AUTH_TOKEN
    return { file, started, isGone: async () => !(await readdir(dir)).includes(`${name}.json.tmp`) }
  }

  test('does not wait for ever: the uploader is ended with all it has started, and nothing is left of it', async () => {
    const { file, started, isGone: isCleared } = await held('awaited')
    const startedAt = performance.now()
    await awaitUpload(started, 1500)
    const waited = performance.now() - startedAt
    const cleared = await isCleared()
    await started.ended

    expect(waited).toBeWithin(1400, 5000)
    expect(cleared).toBe(true)
    expect(await Bun.file(`${file}.exit`).exists()).toBe(false)
    /* Whoever it has started belongs to its group. One that is dead and not yet buried is gone too: in a container nobody may bury it. */
    const isGone = () =>
      !readdirSync('/proc').some((pid) => {
        try {
          const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
          const [state, , group] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
          return group === String(started.pid) && state !== 'Z'
        } catch {
          return false
        }
      })
    for (let attempt = 0; !isGone() && attempt < 100; attempt += 1) await Bun.sleep(50)
    expect(isGone()).toBe(true)
  }, 20_000)

  test('goes on when someone else has killed the uploader', async () => {
    const { started, isGone } = await held('killed')
    await Bun.sleep(300)
    process.kill(-started.pid!, 'SIGKILL')
    await awaitUpload(started, 10_000)

    expect(await isGone()).toBe(true)
  }, 20_000)
})

test('SENTRY_UPLOAD_TARGETS: адрес, организация и имя переменной; остальное пропущено, без самого значения', () => {
  const warn = mock((_text: string) => {})
  const targets = parseTargets(
    `https://errors.example.com/ my-org ERRORS_TOKEN,
     http://10.0.0.7:8080/base  other  OTHER_TOKEN
     errors.example.com my-org ERRORS_TOKEN
     https://errors.example.com my-org a1b2c3d4
     https://user:secret@errors.example.com my-org ERRORS_TOKEN
     https://errors.example.com my-org`,
    warn,
  )

  expect(targets).toEqual([
    { url: 'https://errors.example.com', org: 'my-org', tokenFrom: 'ERRORS_TOKEN', timeoutMs: 60_000 },
    { url: 'http://10.0.0.7:8080/base', org: 'other', tokenFrom: 'OTHER_TOKEN', timeoutMs: 60_000 },
  ])
  expect(warn.mock.calls.map(([text]) => /цель \d/u.exec(text)?.[0])).toEqual(['цель 3', 'цель 4', 'цель 5', 'цель 6'])
  expect(warn.mock.calls.join()).not.toMatch(/a1b2c3d4|secret/u)
})
