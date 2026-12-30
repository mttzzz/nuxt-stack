import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { type FakeSentry, startFakeSentry } from './helpers/fake-sentry.ts'
import { browserScripts, expectedScripts, uploadedScripts } from './helpers/maps.ts'

/* The second kind of project: the build waits for the upload of the source maps, to two stores, and the application has its own OpenTelemetry. */

setDefaultTimeout(60_000)

const SPAN_HANDLER = `
import { trace, context } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { TracerProvider } from '@opentelemetry/sdk-trace'
import { defineHandler } from 'nuxt/server'

context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
trace.setGlobalTracerProvider(new TracerProvider())

export default defineHandler(() =>
  trace.getTracer('app').startActiveSpan('request', (span) => {
    console.error(new Error(span.spanContext().traceId))
    return { ok: true }
  }),
)
`

let sentry: FakeSentry
let other: FakeSentry
let dir: string
let output: string

const build = (release: string, env: Record<string, string> = {}): Promise<string> =>
  buildFixture(dir, {
    FIXTURE_DSN: sentry.dsn,
    SENTRY_RELEASE: release,
    SENTRY_AUTH_TOKEN: 'sntrys_test',
    SENTRY_URL: sentry.url,
    SENTRY_UPLOAD_TARGETS: `${other.url} other-org ERRORS_TOKEN`,
    ERRORS_TOKEN: 'other-secret',
    /* What a refused upload leaves there goes with the project. */
    TMPDIR: join(dir, 'tmp'),
    ...env,
  })

beforeAll(async () => {
  sentry = startFakeSentry()
  other = startFakeSentry({ token: 'other-secret', hasReleases: false })
  dir = await installFixture({ project: ['@opentelemetry'] })
  await mkdir(join(dir, 'tmp'))
  await Bun.write(join(dir, 'server/api/span.get.ts'), SPAN_HANDLER)
  output = await build('release-1')
}, 200_000)
afterAll(async () => {
  await Promise.all([sentry?.stop(), other?.stop(), dir && removeFixture(dir)])
})

async function mapsInOutput(): Promise<string[]> {
  const files = await readdir(join(dir, '.output'), { recursive: true })
  return files.filter((file) => file.includes('.map'))
}

test('карты загружены до конца сборки, в выводе их нет', async () => {
  const expected = await expectedScripts(dir)
  const uploaded = uploadedScripts(sentry)

  expect([...uploaded.values()].some((text) => text.includes('// server/api/span.get.ts'))).toBe(true)
  /* A line Nuxt adds to a chunk at the very end. */
  expect([...uploaded.values()].some((text) => text.startsWith('//# allFunctionsCalledOnLoad'))).toBe(true)
  for (const [id, text] of uploaded) expect(text).toBe(expected.get(id)!)
  expect(await mapsInOutput()).toEqual([])
})

test('the second store has got the same, and what the uploader said is in the output of the build', () => {
  expect(uploadedScripts(other)).toEqual(uploadedScripts(sentry))
  expect(output).toMatch(/example-org\/fixture, релиз release-1, браузер: файлов \d+, карт загружено [1-9]/u)
  expect(output).toMatch(/other-org\/fixture, релиз release-1, сервер: файлов \d+, карт загружено [1-9]/u)
  expect(output).not.toContain('НЕ загружены')
  expect(output).not.toMatch(/other-secret|sntrys_test/u)
})

test('событие внутри спана приложения несёт его трассу', async () => {
  const server = spawnServer(dir, {})
  const url = await listeningUrl(server)
  await fetch(`${url}/api/span`)
  await fetch(`${url}/api/flush`, { method: 'POST' })
  server.kill()
  await server.exited
  const [event] = sentry.takeEvents()

  expect(event?.contexts?.trace?.trace_id).toBe(event!.exception!.values[0]!.value)
})

/* Goes last: the builds here are others. */
test('другой выпуск того же кода и сборка без токена — те же файлы: вкладке нечего качать заново', async () => {
  const before = await browserScripts(dir)

  sentry.behave('refuse')
  const refused = await build('release-2')
  const again = await browserScripts(dir)
  /* The store has refused the maps: the build says so and goes on, and they are not in the image anyway. */
  expect(refused).toContain('Карты исходников в Sentry не загружены, причина выше')
  expect(await mapsInOutput()).toEqual([])

  await build('release-2', { SENTRY_AUTH_TOKEN: '' })
  const withoutToken = await browserScripts(dir)

  expect(before.size).toBeGreaterThan(3)
  expect(again).toEqual(before)
  /* By bytes: a page must not carry anything for the maps, nor be another where nobody uploads them. */
  expect(withoutToken).toEqual(before)
}, 200_000)
