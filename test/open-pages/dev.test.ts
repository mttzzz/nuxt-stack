import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { SESSION, visit } from './helpers.ts'

/* `nuxt dev` draws the form for every request, so that the developer sees what the page fails on — and for the same people as production. */

setDefaultTimeout(300_000)

let dir: string
let server: ReturnType<typeof Bun.spawn>
let url: string

const hasForm = async (cookie = ''): Promise<boolean> =>
  /<input\b[^>]*name="email"/u.test((await visit(`${url}/auth/signin`, { headers: { cookie } })).html)

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['@iconify-json', '@nuxt', 'better-auth', 'tailwindcss'],
  })
  /* It does not take port 0. */
  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = probe
  await probe.stop(true)
  url = `http://127.0.0.1:${String(port)}`
  server = Bun.spawn(
    ['bun', '--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'dev', '--port', String(port), '--host', '127.0.0.1'],
    {
      cwd: dir,
      env: { ...process.env, NODE_ENV: 'development', NUXT_TELEMETRY_DISABLED: '1' },
      stdout: 'ignore',
      stderr: 'inherit',
    },
  )
  /* It answers with a page of its own until the app is built. */
  const deadline = Date.now() + 280_000
  while (!(await hasForm().catch(() => false)) && Date.now() < deadline) await Bun.sleep(500)
})

afterAll(async () => {
  server?.kill()
  await server?.exited
  await removeFixture(dir)
})

test('a signed-in visitor gets the shell, as in production: a drawn form would not be what the app hydrates', async () => {
  expect([await hasForm(), await hasForm(`${SESSION}=x.y`)]).toEqual([true, false])
})
