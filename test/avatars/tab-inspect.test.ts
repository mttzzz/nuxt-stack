import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, chromium } from '@playwright/test'

import { STEPS, visit, WINDOWS } from '../../src/test/inspect/visit.ts'
import { openWindow } from '../../src/test/inspect/window.ts'
import { startTabStand, type TabStand } from './tab.stand.ts'

/* The rules of `nuxt-stack inspect` over the block, the window it opens and a list of people. */
setDefaultTimeout(900_000)

let stand: TabStand
let browser: Browser

beforeAll(async () => {
  stand = await startTabStand()
  browser = await chromium.launch()
  /* Every picture is the same small grey square. */
  const page = await browser.newPage()
  const made = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 })
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#9db8bd'
    pen.fillRect(0, 0, 96, 96)
    return canvas.toDataURL()
  })
  await page.close()
  stand.api.anyPicture = new Uint8Array(Buffer.from(made.slice(made.indexOf(',') + 1), 'base64'))
}, 600_000)
afterAll(async () => {
  await browser.close()
  await stand.stop()
})

/* `?window`: the page drops a drawn face onto the block, so the window is open whenever the page is. */
test.each([
  '/profile',
  '/profile?image=/pictures/elsewhere.png',
  '/profile?window',
  '/profile?window&image=/pictures/elsewhere.png',
  '/list',
  '/list?shots',
])('inspect finds nothing on %s', async (path) => {
  const { seen, failures } = await visit(
    { page: path, path },
    {
      open: (kind) =>
        openWindow(browser, { origin: stand.origin, foreign: /^https?:\/\/(?!127\.0\.0\.1)/u, ...WINDOWS[kind] }),
      steps: STEPS,
      pressed: new Set(),
      deadline: Infinity,
    },
  )
  expect(failures).toEqual([])
  expect(seen.map(({ step, rule, where, what }) => [step, rule, where, what])).toEqual([])
})
