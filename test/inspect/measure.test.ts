import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, type BrowserContextOptions, chromium, type Page } from 'playwright-core'

import { call, prepare } from '../../src/test/inspect/page.ts'
import { CORRECT, DEFECTS } from './stand/look.ts'
import { startStand } from './stand/server.ts'

/* A single look at a page: each defect is named by its own rule, and on correct pages the rules are silent. */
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
  await stand.stop()
})

async function open(path: string, device: BrowserContextOptions): Promise<Page> {
  const page = await browser.newPage(device)
  await page.goto(`${stand.origin}${path}`)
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

test('one cause for the same cell of every row, whatever words of the data its id holds; another cell is another cause', async () => {
  const kinds = async (rows: string) => {
    const page = await browser.newPage(PHONE)
    await page.setContent(`<body><table><tbody>${rows}</tbody></table>`)
    await prepare(page)
    const found = await call(page, 'measure', 'open')
    await page.close()
    return new Set(found.flatMap(({ rule, kind }) => (rule === 'сырой id' ? [kind] : [])))
  }
  const cell = (id: string) => `<td data-testid="${id}">3f2504e0-4f89-41d3-9a0c-0305e82c3301</td>`
  const row = (...ids: string[]) => `<tr>${ids.map(cell).join('')}</tr>`

  expect(
    await kinds(row('note-edit-refusal', 'note-delete-refusal') + row('note-edit-call', 'note-delete-call')),
  ).toEqual(new Set(['td[note-edit-*]', 'td[note-delete-*]']))
  expect(await kinds(row('note-edit') + row('note-edit'))).toEqual(new Set(['td[note-edit]']))
  /* Only one row has it, and it says nothing of the data. */
  expect(await kinds(row('note-edit', 'note-late') + row('note-edit'))).toEqual(
    new Set(['td[note-edit]', 'td[note-late]']),
  )
})

test('a dark background under a photo is not a foreign theme, without the photo it is', async () => {
  const page = await browser.newPage(DESK)
  const tile = (inside: string) => `<div style="width:600px;height:400px;background:#111;margin:20px">${inside}</div>`
  await page.setContent(
    `<html class="light"><body>${tile('')}${tile('<canvas style="width:600px;height:390px"></canvas>')}`,
  )
  await prepare(page)
  const found = await call(page, 'measure', 'open')
  await page.close()
  expect(found.filter(({ rule }) => rule === 'чужая тема')).toHaveLength(1)
})

test('a read is silent on purpose when everyone who shows it has marked it so', async () => {
  /* On the stand: a request of a page is an address relative to it. */
  const page = await open('/ok-clip', DESK)
  /* The cache of vue-query, as far as the mark and the address of a failed request go. */
  await page.evaluate(() => {
    type Observer = [isMarked: boolean, enabled?: boolean]
    const query = (state: object, ...observers: Observer[]) => ({
      state,
      observers: observers.map(([isMarked, enabled]) => ({
        options: { enabled, meta: isMarked ? { ownFailure: true } : undefined },
      })),
    })
    const failed = (request: string) => ({ error: { request }, fetchFailureReason: null })
    const queries = [
      query(failed('/api/counts'), [true]),
      query({ error: null, fetchFailureReason: { request: '/api/retried?page=2' } }, [true]),
      query(failed('/api/idle'), [true], [false, false]),
      query(failed('/api/shared'), [true], [false]),
      query(failed('/api/plain'), [false]),
      query({ error: new Error('wrapped by the project'), fetchFailureReason: null }, [true]),
    ]
    Object.assign(globalThis, {
      useNuxtApp: () => ({
        vueApp: { _context: { provides: { VUE_QUERY_CLIENT: { getQueryCache: () => ({ getAll: () => queries }) } } } },
      }),
    })
  })
  const silent = await call(page, 'silentReads')
  await page.close()
  expect(silent).toEqual(['/api/counts', '/api/retried', '/api/idle'])
})

describe('правильные страницы', () => {
  test.each(
    Object.keys(CORRECT).flatMap((path) => [[path, 'телефон', PHONE] as const, [path, 'компьютер', DESK] as const]),
  )('%s, %s', async (path, _name, device) => {
    expect(await look(path, device)).toEqual([])
  })
})
