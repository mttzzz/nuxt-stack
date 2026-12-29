import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { type Browser, chromium } from 'playwright-core'

import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* `nuxt dev` names the files of a dependency otherwise than a build: the languages have to come in there too. */

setDefaultTimeout(300_000)

let dir: string
let server: ReturnType<typeof Bun.spawn>
let browser: Browser
let url: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: [
      '@iconify-json',
      '@internationalized',
      '@nuxt',
      '@nuxtjs',
      '@tanstack',
      'drizzle-orm',
      'tailwindcss',
      'zod',
    ],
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
  browser = await chromium.launch()
  /* It answers with a page of its own until the app is built. */
  const isBuilt = async (): Promise<boolean> => (await (await fetch(url)).text()).includes('__NUXT')
  const deadline = Date.now() + 280_000
  while (!(await isBuilt().catch(() => false)) && Date.now() < deadline) await Bun.sleep(300)
})

afterAll(async () => {
  await browser?.close()
  server?.kill()
  await server?.exited
  await removeFixture(dir)
})

test('the tab speaks the chosen language, the server the default one', async () => {
  const context = await browser.newContext()
  await context.addCookies([{ name: 'i18n_redirected', value: 'es', url }])
  const page = await context.newPage()
  await page.goto(`${url}/auth/signin`)
  await page.getByRole('button', { name: 'Obtener un código' }).waitFor({ timeout: 120_000 })
  const refusal = await (await fetch(`${url}/api/refuse?what=forbidden`, { method: 'POST' })).json()
  expect(refusal.message).toBe('You don’t have permission to do this')
})
