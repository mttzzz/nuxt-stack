import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { chromium } from 'playwright-core'

import { type BoardStand, startBoardStand } from './board.stand.ts'

/* A portal with `/profile` and without `/voice`: neither the part nor `@tanstack/vue-query` is there. */
setDefaultTimeout(120_000)

let stand: BoardStand

beforeAll(async () => {
  stand = await startBoardStand({ isWithoutVoice: true })
}, 600_000)
afterAll(() => stand.stop())

test('it builds without what the chat needs and asks nothing of voice', async () => {
  const assets = join(stand.dir, '.output/public/_nuxt')
  const scripts = (await readdir(assets)).filter((name) => name.endsWith('.js'))
  const built = await Promise.all(scripts.map((name) => Bun.file(join(assets, name)).text()))
  expect(built.join('\n')).not.toContain('/api/voice')
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const failures: string[] = []
  page.on('pageerror', (error) => failures.push(error.message))
  await page.goto(`${stand.origin}/?portal=money`)
  await page.locator('[data-profile-tile="devices"]').waitFor()
  expect(await page.locator('[data-profile-chat]').count()).toBe(0)
  expect(failures).toEqual([])
  await browser.close()
})
