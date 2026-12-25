import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, type BrowserContextOptions, chromium, type Page } from 'playwright-core'

import { call, prepare } from '../../src/test/inspect/page.ts'
import { CORRECT, DEFECTS } from './stand/look.ts'
import { startStand } from './stand/server.ts'

/* Один взгляд на страницу: каждая поломка названа своим правилом, на правильных страницах правила молчат. */
setDefaultTimeout(60_000)

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 800 } }

const stand = startStand()
let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(async () => {
  await browser.close()
  await stand.stop(true)
})

async function open(path: string, device: BrowserContextOptions): Promise<Page> {
  const page = await browser.newPage(device)
  await page.goto(`http://127.0.0.1:${String(stand.port)}${path}`)
  await prepare(page)
  return page
}

async function look(path: string, device = PHONE) {
  const page = await open(path, device)
  const found = await call(page, 'measure', 'open')
  await page.close()
  return found
}

describe('поломки', () => {
  test.each(Object.entries(DEFECTS))('%s', async (path, { rule }) => {
    const found = await look(path)
    expect(found.map((finding) => finding.rule)).toContain(rule)
  })
})

describe('правильные страницы', () => {
  test.each(
    Object.keys(CORRECT).flatMap((path) => [[path, 'телефон', PHONE] as const, [path, 'компьютер', DESK] as const]),
  )('%s, %s', async (path, _name, device) => {
    expect(await look(path, device)).toEqual([])
  })
})
