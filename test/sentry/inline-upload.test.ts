import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { type FakeSentry, startFakeSentry } from './helpers/fake-sentry.ts'

/* Второй вид проекта: карты грузит сама сборка, а у приложения есть свой OpenTelemetry. */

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

beforeAll(async () => {
  sentry = startFakeSentry()
  dir = await installFixture({ project: ['@opentelemetry'] })
  await Bun.write(join(dir, 'server/api/span.get.ts'), SPAN_HANDLER)
  await buildFixture(dir, {
    FIXTURE_DSN: sentry.dsn,
    SENTRY_RELEASE: 'release-1',
    SENTRY_AUTH_TOKEN: 'sntrys_test',
    SENTRY_URL: sentry.url,
  })
})
afterAll(async () => {
  await Promise.all([sentry?.stop(), dir && removeFixture(dir)])
})

test('карты загружены до конца сборки, в выводе их нет', async () => {
  expect(sentry.apiCalls).toContain('POST /api/0/organizations/example-org/artifactbundle/assemble/')
  const output = await readdir(join(dir, '.output'), { recursive: true })
  expect(output.filter((file) => file.includes('.map'))).toEqual([])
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
