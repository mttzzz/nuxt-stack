import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type BrowserContext, chromium } from 'playwright-core'

import { KEY, settled, startPortal } from './helpers/portal.ts'

/* A real copy of a tab, as its menu makes it: only an extension can ask for one. */
setDefaultTimeout(120_000)

declare const chrome: {
  tabs: {
    query: (what: object) => Promise<{ id: number; url: string }[]>
    duplicate: (id: number) => Promise<unknown>
  }
}

let portal: Awaited<ReturnType<typeof startPortal>>
let dir: string
let context: BrowserContext
beforeAll(async () => {
  portal = await startPortal()
  dir = await mkdtemp(join(tmpdir(), 'tab-copy-'))
  const extension = join(dir, 'extension')
  await mkdir(extension)
  await Bun.write(
    join(extension, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'copies a tab',
      version: '1',
      permissions: ['tabs'],
      background: { service_worker: 'worker.js' },
    }),
  )
  await Bun.write(join(extension, 'worker.js'), '')
  context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  await context.addInitScript(() => localStorage.setItem('who', 'anna'))
}, 300_000)
afterAll(async () => {
  await context?.close()
  await portal?.stop()
  if (dir) await rm(dir, { recursive: true, force: true })
})

test('the copy of a tab gets nothing of what the original keeps, even if that is hidden and has written it', async () => {
  const page = await context.newPage()
  await page.goto(`${portal.origin}/plain`)
  await settled(page)
  await page.getByLabel('Название').fill('Заказ')
  await page.waitForTimeout(150)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(await page.evaluate((key) => sessionStorage.getItem(key), KEY)).toContain('Заказ')
  /* What the copy has found at its start. */
  await context.addInitScript((key) => {
    Reflect.set(globalThis, 'found', sessionStorage.getItem(key) ?? '')
  }, KEY)

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const opening = context.waitForEvent('page')
  await worker.evaluate(async (path) => {
    const tab = (await chrome.tabs.query({})).find(({ url }) => url.endsWith(path))
    if (tab) await chrome.tabs.duplicate(tab.id)
  }, '/plain')
  const copy = await opening
  await copy.waitForURL(/plain/u)
  await settled(copy)
  /* The storage was copied: what keeps it from the copy is that this is no reload. */
  expect(await copy.evaluate(() => String(Reflect.get(globalThis, 'found')))).toContain('Заказ')
  const type = await copy.evaluate(() =>
    performance.getEntriesByType('navigation').map((entry) => 'type' in entry && entry.type),
  )
  process.stdout.write(`the copy of a tab is a navigation of the type ${type.join()}\n`)
  expect(type).not.toContain('reload')
  expect(await copy.getByLabel('Название').inputValue()).toBe('')
  await copy.reload()
  await settled(copy)
  expect(await copy.getByLabel('Название').inputValue()).toBe('')
})
