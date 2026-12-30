import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { type FakeSentry, startFakeSentry } from './helpers/fake-sentry.ts'
import { shownPlace } from './helpers/maps.ts'

/* `stack.sentry.client: false`: the production build of a site without JavaScript, where `@sentry/vue` is not installed. */

setDefaultTimeout(60_000)

let sentry: FakeSentry
let dir: string
let server: ReturnType<typeof spawnServer>
let url: string

beforeAll(async () => {
  sentry = startFakeSentry()
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/server-only'),
    missing: ['@sentry/vue'],
  })
  await buildFixture(dir, {
    FIXTURE_DSN: sentry.dsn,
    SENTRY_RELEASE: 'release-1',
    SENTRY_AUTH_TOKEN: 'sntrys_test',
    SENTRY_URL: sentry.url,
  })
  server = spawnServer(dir, {})
  url = await listeningUrl(server)
})
afterAll(async () => {
  server?.kill()
  await server?.exited
  await sentry?.stop()
  await removeFixture(dir)
})

test('на странице нет ни скриптов, ни адреса Sentry', async () => {
  const html = await (await fetch(url)).text()

  expect(html).toContain('<h1>Витрина</h1>')
  /* The browser reads Nuxt's preload rules itself; they are not executed as a script. */
  expect(html.replaceAll('<script type="speculationrules">', '')).not.toContain('<script')
  expect(html).not.toContain('sentry')
})

test('туннеля нет: 404, как у любого неизвестного адреса', async () => {
  const response = await fetch(`${url}/api/sentry-tunnel`, {
    method: 'POST',
    body: '{"dsn":"named"}\n{"type":"event"}\n{}\n',
  })

  expect(response.status).toBe(404)
  expect(sentry.takeEvents()).toEqual([])
})

test.each([
  ['ручка', '/api/boom', 'TypeError: ручка упала', /server\/api\/boom\.get\.ts$/u],
  /* Built twice, by Vite and then by Nitro. */
  ['отрисовка страницы', '/?broken', 'RangeError: страница не нарисована', /app\/pages\/index\.vue$/u],
])('%s упала — одно событие с релизом и строкой исходника', async (_name, path, title, file) => {
  const response = await fetch(url + path)
  await fetch(`${url}/api/flush`, { method: 'POST' })
  const [event, ...rest] = sentry.takeEvents()
  const value = event?.exception?.values.at(-1)

  expect(response.status).toBe(500)
  expect(`${value?.type}: ${value?.value}`).toBe(title)
  expect(event?.release).toBe('release-1')
  expect(rest).toEqual([])
  expect(shownPlace(sentry, event!)).toEqual({
    file: expect.stringMatching(file),
    text: expect.stringContaining(title.split(': ')[1]!),
  })
})

test('релиз с коммитами заведён, как и у проекта с браузером', () => {
  expect(sentry.apiCalls.some((call) => call.includes('/releases/'))).toBe(true)
})

test('с браузером, но без `@sentry/vue`, сборка падает и говорит, что делать', async () => {
  const build = buildFixture(dir, { FIXTURE_DSN: sentry.dsn, FIXTURE_BROWSER: '1' })
  await expect(build).rejects.toThrow('[nuxt-stack] ошибкам браузера нужен')
})
