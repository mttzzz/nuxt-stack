import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { type FakeSentry, startFakeSentry } from './helpers/fake-sentry.ts'
import { runningScripts, uploadedScripts } from './helpers/maps.ts'

/* The second kind of project: the build itself uploads the source maps, and the application has its own OpenTelemetry. */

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
let dir: string
let output: string

const build = (release: string): Promise<string> =>
  buildFixture(dir, {
    FIXTURE_DSN: sentry.dsn,
    SENTRY_RELEASE: release,
    SENTRY_AUTH_TOKEN: 'sntrys_test',
    SENTRY_URL: sentry.url,
    SENTRY_UPLOAD_TARGETS: 'https://errors.example.com my-org ERRORS_TOKEN',
    /* What a refused upload leaves there goes with the project. */
    TMPDIR: join(dir, 'tmp'),
  })

beforeAll(async () => {
  sentry = startFakeSentry()
  dir = await installFixture({ project: ['@opentelemetry'] })
  await mkdir(join(dir, 'tmp'))
  await Bun.write(join(dir, 'server/api/span.get.ts'), SPAN_HANDLER)
  output = await build('release-1')
})
afterAll(async () => {
  await Promise.all([sentry?.stop(), dir && removeFixture(dir)])
})

async function mapsInOutput(): Promise<string[]> {
  const files = await readdir(join(dir, '.output'), { recursive: true })
  return files.filter((file) => file.includes('.map'))
}

test('карты загружены до конца сборки, в выводе их нет', async () => {
  const running = await runningScripts(dir)
  const uploaded = uploadedScripts(sentry)

  expect([...uploaded.values()].some((text) => text.includes('// server/api/span.get.ts'))).toBe(true)
  /* A line Nuxt adds to a chunk at the very end. */
  expect([...uploaded.values()].some((text) => text.startsWith('//# allFunctionsCalledOnLoad'))).toBe(true)
  for (const [id, text] of uploaded) expect(text.replace(`\n//# debugId=${id}`, '')).toBe(running.get(id)!)
  expect(await mapsInOutput()).toEqual([])
})

test('вторые адреса без отдельного процесса не работают, и сборка об этом говорит', () => {
  expect(output.match(/SENTRY_UPLOAD_TARGETS не используется/gu)).toHaveLength(1)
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

/* Goes last: the build here is a second one. */
test('другой выпуск того же кода — те же файлы: вкладке нечего качать заново', async () => {
  const chunks = async (): Promise<string[]> => {
    const files = await readdir(join(dir, '.output/public/_nuxt'), { recursive: true })
    return files.filter((file) => file.endsWith('.js')).toSorted()
  }
  const before = await chunks()

  sentry.behave('refuse')
  await build('release-2')

  expect(before.length).toBeGreaterThan(0)
  expect(await chunks()).toEqual(before)
  /* The store has refused the maps: they are not in the image anyway. */
  expect(await mapsInOutput()).toEqual([])
})
