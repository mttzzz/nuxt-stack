import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, type BrowserContext, chromium } from 'playwright-core'

import { type Stand, startStand, until } from './client-stand.ts'
import { REDIS } from './gate-helpers.ts'

/* Two nodes of Centrifugo over one Redis, and the build of a project without the deploy guard. */

setDefaultTimeout(120_000)

interface Probe {
  applied: number[]
  steps: () => { phase: string }[]
}

let stand: Stand
let browser: Browser
beforeAll(async () => {
  ;[stand, browser] = await Promise.all([
    startStand({ redis: REDIS, build: { WITHOUT_DEPLOY_GUARD: '1' } }),
    chromium.launch(),
  ])
}, 180_000)
afterAll(async () => {
  await browser?.close()
  await stand?.stop()
})

test('where nobody tells of the end of the first screen the connection comes at once', async () => {
  const { page, context } = await stand.openTab(browser, { isEager: false })
  expect(await page.evaluate(() => performance.now())).toBeLessThan(3000)
  await context.close()
})

test('the connection may stand on another host than the page', async () => {
  const other = stand.origin.replace('127.0.0.1', 'localhost')
  const addresses: string[] = []
  const { page, context } = await stand.openTab(browser, {
    path: `/?at=${encodeURIComponent(other)}`,
    prepare: async (opened) => {
      opened.on('websocket', (socket) => addresses.push(socket.url()))
    },
  })
  expect(addresses).toEqual([`${other.replace('http', 'ws')}/connection/websocket`])
  expect(new URL(page.url()).hostname).toBe('127.0.0.1')
  await context.close()
})

test('a node dies under twenty tabs: every message comes to each of them once and in order', async () => {
  const contexts: BrowserContext[] = []
  const tabs: Awaited<ReturnType<Stand['openTab']>>[] = []
  for (let index = 0; index < 20; index += 1) {
    const tab = await stand.openTab(browser, { path: '/?seeded' })
    contexts.push(tab.context)
    tabs.push(tab)
  }
  const TOTAL = 90
  /* What the gate has not taken is not the tab's to bring: the server makes up for it with `@resync`. */
  const sent: number[] = []
  let killedAt = 0
  for (let id = 1; id <= TOTAL; id += 1) {
    if (id === 30) {
      killedAt = performance.now()
      void stand.kit.nodes[0]!.kill()
    }
    const { published } = await stand.publish('group/team', { t: 'notice', d: { id } })
    if (published[0] !== false) sent.push(id)
    await Bun.sleep(20)
  }
  const applied = (page: (typeof tabs)[number]['page']) =>
    page.evaluate(() => (Reflect.get(window, 'probe') as Probe).applied)
  await until(
    async () => (await Promise.all(tabs.map(({ page }) => applied(page)))).every((ids) => ids.length >= sent.length),
    'все сообщения у всех',
    30_000,
  )
  console.log(
    `не взято шлюзом: ${String(TOTAL - sent.length)}; все вкладки получили всё через ${String(Math.round(performance.now() - killedAt))} мс после гибели узла`,
  )
  await Bun.sleep(1000)
  for (const { page } of tabs) expect(await applied(page)).toEqual(sent)
  const states = await Promise.all(
    tabs.map(({ page }) =>
      page.evaluate(() => (Reflect.get(window, 'probe') as Probe).steps().map(({ phase }) => phase)),
    ),
  )
  /* The node had some of them, or nothing is proven. */
  expect(states.filter((each) => each.filter((phase) => phase === 'live').length > 1).length).toBeGreaterThan(3)
  await Promise.all(contexts.map((context) => context.close()))
})
