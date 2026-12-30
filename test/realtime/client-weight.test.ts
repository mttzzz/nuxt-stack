import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { brotliCompressSync } from 'node:zlib'

import { type Browser, chromium } from 'playwright-core'

import { measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import { type Stand, startStand } from './client-stand.ts'

/* What live messages add to a page: a portal calls `provideRealtime` in a plugin, so a guest on the sign-in page pays for it as well. */

setDefaultTimeout(120_000)

/* Of the machinery, `src/realtime/client/ring.ts`, and of the SDK. */
const LATER = ['nuxt-stack:rang:', 'unsubscribe called']
/* Of brotli. The guard against files that did not come (`importQuietly`) is a part of it, and a portal with Sentry has that anyway.
   Some 1,600 today; the compression of one large file moves the difference by a hundred bytes or two for any line elsewhere. The
   machinery is five times this. */
const BUDGET = 2000

let browser: Browser
let stands: Record<'live' | 'plain', Stand>
beforeAll(async () => {
  const overlay = `${import.meta.dir}/fixtures/weight-app`
  browser = await chromium.launch()
  const live = await startStand({ overlay })
  stands = { live, plain: await startStand({ overlay, build: { WITHOUT_REALTIME: '1' } }) }
}, 300_000)
afterAll(async () => {
  await browser?.close()
  await Promise.all(Object.values(stands ?? {}).map((stand) => stand.stop()))
})

const textOf = async (url: string): Promise<string> => (await fetch(url)).text()

async function firstScreenOf({ origin }: Stand, path: string, ready: string, user?: string) {
  const context = await browser.newContext()
  if (user !== undefined) await context.addCookies([{ name: 'user', value: user, url: origin }])
  const { files } = await measureFirstScreen(await context.newPage(), `${origin}${path}`, ready)
  await context.close()
  const textsOf = (kind: 'js' | 'css') =>
    Promise.all(files.filter((file) => file.kind === kind).map(({ url }) => textOf(url)))
  const weigh = (texts: string[]): number => texts.reduce((sum, text) => sum + brotliCompressSync(text).length, 0)
  const js = await textsOf('js')
  return { js: weigh(js), css: weigh(await textsOf('css')), steps: files.at(-1)!.step, text: js.join('\n') }
}

test.each([
  ['a guest', '/other', 'a', undefined],
  ['a signed-in person', '/rows', '[data-testid=titles]', 'anna'],
])('%s has nothing of the machinery with the first screen', async (who, path, ready, user) => {
  const live = await firstScreenOf(stands.live, path, ready, user)
  const plain = await firstScreenOf(stands.plain, path, ready, user)
  process.stdout.write(`live messages add ${String(live.js - plain.js)} bytes of JS to the page of ${who}\n`)
  for (const word of LATER) expect(live.text).not.toContain(word)
  expect(live.js - plain.js).toBeLessThan(BUDGET)
  expect(live.css).toBe(plain.css)
  expect(live.steps).toBe(plain.steps)
})

test('the machinery and the SDK come together, for whoever is signed in, and to a guest never', async () => {
  const loaded = async (user: string | null): Promise<string[]> => {
    const files = new Set<string>()
    const { context } = await stands.live.openTab(browser, {
      user,
      path: '/rows',
      isOn: false,
      prepare: async (page) => {
        page.on('request', (request) => request.resourceType() === 'script' && files.add(request.url()))
      },
    })
    await Bun.sleep(1500)
    await context.close()
    const texts = await Promise.all([...files].map(textOf))
    return LATER.map((word) => texts.findIndex((text) => text.includes(word))).map(String)
  }
  expect(await loaded(null)).toEqual(['-1', '-1'])
  const [machinery, sdk] = await loaded('boris')
  expect(machinery).not.toBe('-1')
  expect(sdk).toBe(machinery)
})
