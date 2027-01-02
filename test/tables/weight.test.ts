import { expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'

import { type Browser, chromium } from 'playwright-core'

import { measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* What the package adds to the first screen: `DataTable` itself, and the styles and plugins that every page of a portal gets, a guest's too. Nuxt UI stands on both sides, so its new versions hardly move the number. */

setDefaultTimeout(120_000)

/* Of brotli. 27,010 and 27,240 today, with 7,230 of styles; the compression of a large file moves the difference by fifty bytes for a line elsewhere.
   What only a touch, a scroll or a press needs may come after the first screen. */
const BUDGETS = [
  { name: 'a table', own: 'own', plain: 'plain', js: 27_090, css: 7_680 },
  /* With `UForm` on both sides, and `useEditForm` on ours. */
  {
    name: 'a table, a form and a window with another one',
    own: 'own-form',
    plain: 'plain-form',
    js: 27_320,
    css: 7_680,
  },
  { name: 'a sign-in page', own: 'own-sign', plain: 'plain-sign', js: 9_370, css: 6_740 },
]

async function weigh(browser: Browser, page: string, env: Record<string, string> = {}) {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/weight'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, { ...env, WEIGHT_PAGE: page })
  const server = spawnServer(dir, {})
  try {
    const { files } = await measureFirstScreen(
      await browser.newPage(),
      `${await listeningUrl(server)}/${page}`,
      page.endsWith('sign') ? 'input' : 'tbody td',
    )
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

test.each(BUDGETS)('the page of $name is no heavier than agreed', async ({ name, own, plain, ...budget }) => {
  const browser = await chromium.launch()
  try {
    const [ours, theirs] = await Promise.all([weigh(browser, own), weigh(browser, plain, { WITHOUT_STACK: '1' })])
    const added = { js: ours.js - theirs.js, css: ours.css - theirs.css }
    process.stdout.write(`${name}: the package adds ${String(added.js)} bytes of JS and ${String(added.css)} of CSS\n`)
    expect(added.js).toBeLessThan(budget.js)
    expect(added.css).toBeLessThan(budget.css)
  } finally {
    await browser.close()
  }
})
