import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, chromium } from '@playwright/test'

import { STEPS, visit, WINDOWS } from '../../src/test/inspect/visit.ts'
import { openWindow } from '../../src/test/inspect/window.ts'
import { type BoardStand, startBoardStand } from './board.stand.ts'

/* The rules of `nuxt-stack inspect` over the profile: the richest portal, one that asks for attention, the longest words. */
setDefaultTimeout(900_000)

let stand: BoardStand
let browser: Browser

beforeAll(async () => {
  stand = await startBoardStand()
  browser = await chromium.launch()
}, 600_000)
afterAll(async () => {
  await browser.close()
  await stand.stop()
})

test.each(['/?portal=money', '/?portal=offers', '/?portal=stress'])('inspect finds nothing on %s', async (path) => {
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
