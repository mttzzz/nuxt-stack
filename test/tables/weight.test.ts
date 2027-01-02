import { expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'

import { type Browser, chromium } from 'playwright-core'

import { measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* What the package adds to the first screen of a page with a table: `DataTable` itself, and the styles and plugins that every page of a portal
   gets, a guest's too. Nuxt UI stands on both sides, so its new versions hardly move the number. */

setDefaultTimeout(120_000)

/* Of brotli. 26,510 and 7,620 today; the compression of a large file moves the difference by a hundred bytes for a line elsewhere.
   What only a touch, a scroll or a press needs may come after the first screen. */
const BUDGET = { js: 26_650, css: 7_680 }

async function weigh(browser: Browser, path: string, env: Record<string, string>) {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/weight'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, env)
  const server = spawnServer(dir, {})
  try {
    const { files } = await measureFirstScreen(await browser.newPage(), (await listeningUrl(server)) + path, 'tbody td')
    const sum = async (kind: 'js' | 'css'): Promise<number> => {
      const own = files.filter((file) => file.kind === kind)
      const texts = await Promise.all(own.map(async ({ url }) => (await fetch(url)).bytes()))
      return texts.reduce((total, text) => total + brotliCompressSync(text).length, 0)
    }
    return { js: await sum('js'), css: await sum('css') }
  } finally {
    server.kill()
    await server.exited
    await removeFixture(dir)
  }
}

test('the page of a table is no heavier than agreed', async () => {
  const browser = await chromium.launch()
  try {
    const [own, plain] = await Promise.all([
      weigh(browser, '/own', {}),
      weigh(browser, '/plain', { WITHOUT_STACK: '1' }),
    ])
    const added = { js: own.js - plain.js, css: own.css - plain.css }
    process.stdout.write(`the package adds ${String(added.js)} bytes of JS and ${String(added.css)} of CSS\n`)
    expect(added.js).toBeLessThan(BUDGET.js)
    expect(added.css).toBeLessThan(BUDGET.css)
  } finally {
    await browser.close()
  }
})
