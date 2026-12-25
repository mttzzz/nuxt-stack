import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { UploadManifest } from '../../src/sentry/build/sourcemaps.ts'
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

async function upload(manifest: Partial<UploadManifest>) {
  const file = join(dir, 'manifest.json')
  await Bun.write(file, JSON.stringify({ version: 1, org: 'example-org', project: 'my-app', dirs: [dir], ...manifest }))
  const child = Bun.spawn(['bun', UPLOADER, file], {
    env: { ...process.env, SENTRY_AUTH_TOKEN: 'sntrys_test', SENTRY_CLI_NO_TELEMETRY: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return { output, code }
}

test('карт в сборке нет — код 1: выкатка обязана об этом предупредить', async () => {
  await Bun.write(join(dir, 'entry.js'), 'console.log(1)')
  const { code, output } = await upload({ url: sentry.url })

  expect(code).toBe(1)
  expect(output).toContain('карт загружено 0')
})

test('Sentry недоступен — код 1, причина в журнале', async () => {
  await Promise.all([
    Bun.write(join(dir, 'entry.js'), '//# debugId=6f1c2a8e-3b7d-4c11-9a52-0e4f8d2b7c13\nconsole.log(1)'),
    Bun.write(join(dir, 'entry.js.map'), '{"version":3,"sources":["a.ts"],"names":[],"mappings":"AAAA"}'),
  ])
  const { code, output } = await upload({ url: 'http://127.0.0.1:9' })

  expect(code).toBe(1)
  expect(output).toContain('ошибка: ')
}, 60_000)
