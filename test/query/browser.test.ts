import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, Page } from 'playwright-core'

import type { kit as Kit } from '../errors/helpers/browser-kit.ts'
import { engines } from '../errors/helpers/browsers.ts'
import type { FaultServer } from '../errors/helpers/fault-server.ts'
import { openKit, startKitServer } from '../errors/helpers/page.ts'

/* Без сети в настоящем браузере: `navigator.onLine` и события ставит движок, клиент — тот же, что в приложении. */

setDefaultTimeout(60_000)

/* Глобал страницы: им пользуется только код внутри `page.evaluate`. */
declare const kit: typeof Kit

/* Проверка «ничего не произошло» за пределами самой длинной первой паузы повтора (1 с): событием это не поймать. */
const PAST_FIRST_PAUSE_MS = 1500

let server: FaultServer
beforeAll(async () => {
  server = await startKitServer({
    '/data': { body: '{"rows":1}' },
    '/fresh': { body: '{"rows":2}' },
    '/write': { body: '{}' },
  })
})
afterAll(() => server.stop())

describe.each(engines.map(({ name, launch }) => [name, launch] as const))('%s', (_name, launch) => {
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    browser = await launch()
    page = await openKit(browser, server.url)
  })
  afterAll(() => browser.close())

  const setOffline = (offline: boolean) => page.context().setOffline(offline)

  test('запись отказывает сразу и не уходит, когда сеть вернулась; упавшее чтение перечитывается само', async () => {
    const before = { data: server.hits('/data'), write: server.hits('/write') }
    await page.evaluate(() => kit.query.start(0))
    await setOffline(true)
    await page.evaluate(() => {
      kit.query.write('/write')
      kit.query.read('/data')
    })
    await page.waitForFunction(() => kit.query.writeState('/write').status !== 'idle')
    await page.waitForFunction(() => kit.query.readState('/data').status !== 'pending')
    expect(await page.evaluate(() => kit.query.writeState('/write'))).toEqual({
      status: 'error',
      isPaused: false,
      kind: 'network',
    })
    expect(await page.evaluate(() => kit.query.readState('/data'))).toMatchObject({
      status: 'error',
      fetchStatus: 'idle',
      errorUpdateCount: 1,
      kind: 'network',
      offline: true,
    })

    await setOffline(false)
    await page.waitForFunction(() => kit.query.readState('/data').status === 'success')
    expect(await page.evaluate(() => kit.query.readState('/data').data)).toEqual({ rows: 1 })
    expect(server.hits('/data') - before.data).toBe(1)
    expect(server.hits('/write') - before.write).toBe(0)
  })

  test('вечно свежие данные по возврату сети не перечитываются', async () => {
    const before = server.hits('/fresh')
    await page.evaluate(() => {
      kit.query.start(Number.POSITIVE_INFINITY)
      kit.query.read('/fresh')
    })
    await page.waitForFunction(() => kit.query.readState('/fresh').status === 'success')
    await setOffline(true)
    /* Соседнее чтение упало без сети: по его перечитыванию видно, что возврат сети обработан. */
    await page.evaluate(() => kit.query.read('/data'))
    await page.waitForFunction(() => kit.query.readState('/data').status === 'error')
    await setOffline(false)
    await page.waitForFunction(() => kit.query.readState('/data').status === 'success')
    expect(server.hits('/fresh') - before).toBe(1)
  })

  test('retryRead не повторяет со скрытой вкладки и ждёт её возврата', async () => {
    const before = server.hits('/data')
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      kit.retry()
    })
    await page.waitForFunction(() => kit.retried.failed === 1)
    await page.waitForTimeout(PAST_FIRST_PAUSE_MS)
    expect(server.hits('/data') - before).toBe(0)
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForFunction(() => kit.retried.result !== undefined)
    expect(await page.evaluate(() => kit.retried.attempts)).toBe(2)
  })

  test('retryRead после обрыва ждёт сеть, если она пропала за время паузы', async () => {
    const before = server.hits('/data')
    await page.evaluate(() => kit.retry())
    await page.waitForFunction(() => kit.retried.failed === 1)
    await setOffline(true)
    await page.waitForTimeout(PAST_FIRST_PAUSE_MS)
    expect(await page.evaluate(() => kit.retried.attempts)).toBe(1)
    await setOffline(false)
    await page.waitForFunction(() => kit.retried.result !== undefined)
    expect(server.hits('/data') - before).toBe(1)
  })
})
