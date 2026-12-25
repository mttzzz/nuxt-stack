import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, chromium } from '@playwright/test'

import { STEPS, visit, type Visit, WINDOWS } from '../../src/test/inspect/visit.ts'
import { openWindow } from '../../src/test/inspect/window.ts'
import { ACTED, ACTED_CORRECT } from './stand/act.ts'
import { CORRECT } from './stand/look.ts'
import { startStand } from './stand/server.ts'

/* Actions on a page: each breakage is named by its step, and on correct pages all steps stay silent. */
setDefaultTimeout(600_000)

const stand = startStand()
let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(async () => {
  await browser.close()
  await stand.stop()
})

/* Pages in parallel: each takes up to five browser windows. */
let free = 4
const waiting: (() => void)[] = []

async function inspect(path: string, steps = STEPS): Promise<Visit> {
  if (free === 0) await new Promise<void>((resolve) => waiting.push(resolve))
  else free -= 1
  try {
    return await visit(
      { page: path, path },
      {
        open: (kind) =>
          openWindow(browser, { origin: stand.origin, foreign: /^https?:\/\/(?!127\.0\.0\.1)/u, ...WINDOWS[kind] }),
        steps,
        pressed: new Set(),
        deadline: Infinity,
      },
    )
  } finally {
    const next = waiting.shift()
    if (next === undefined) free += 1
    else next()
  }
}

describe.concurrent('поломки', () => {
  test.each(Object.entries(ACTED))('%s', async (path, { step, rule }) => {
    const { seen, failures } = await inspect(
      path,
      STEPS.filter(({ name }) => name === step),
    )
    expect(failures).toEqual([])
    expect(seen.map((finding) => finding.rule)).toContain(rule)
  })
})

/* The browser writes about the same refusal to the console. */
test('a refused request is named once', async () => {
  const { seen } = await inspect(
    '/refused',
    STEPS.filter(({ name }) => name === 'телефон'),
  )
  expect(seen.map(({ rule }) => rule)).toEqual(['сервер отказал'])
})

describe.concurrent('правильные страницы', () => {
  test.each([...Object.keys(ACTED_CORRECT), ...Object.keys(CORRECT)])('%s', async (path) => {
    const { seen, failures } = await inspect(path)
    expect(failures).toEqual([])
    expect(seen.map(({ step, rule, where, what }) => [step, rule, where, what])).toEqual([])
  })
})

/* Everything found has been clicked, typed into and submitted, yet the stand's data is intact. */
test('ни одна запись не дошла до сервера', () => {
  expect(stand.writes).toEqual([])
})
