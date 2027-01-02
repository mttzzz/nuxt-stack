import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { release, startPortal } from './helpers/portal.ts'

/* A project that has written nothing for a new version, in a production build: what a person reads, and where. */
setDefaultTimeout(120_000)

declare const act: {
  write: () => void
  finish: () => void
  busy: (value: boolean) => void
  fail: () => Promise<void>
  tell: (duration: number) => void
  go: (path: string) => Promise<void>
  window: () => void
}

let portal: Awaited<ReturnType<typeof startPortal>>
let silent: Awaited<ReturnType<typeof startPortal>>
beforeAll(async () => {
  ;[portal, silent] = await Promise.all([startPortal(), startPortal({ FIXTURE_NOTICE: 'false' })])
}, 300_000)
afterAll(() => Promise.all([portal, silent].map((one) => one?.stop())))

const PHONE = { width: 390, height: 844 }
const DESK = { width: 1280, height: 800 }
/** As Nuxt UI leaves to the edge. */
const GAP = 16

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let page: Page
  let errors: string[]
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await page.context().close()
    expect(errors).toEqual([])
  })

  async function open(path: string, options: BrowserContextOptions = {}, from = portal): Promise<void> {
    errors = []
    const context = await browser.newContext({ viewport: PHONE, reducedMotion: 'reduce', ...options })
    page = await context.newPage()
    page.on('pageerror', ({ message }) => errors.push(message))
    await page.goto(from.origin + path)
    await page.waitForFunction(() => 'act' in window)
    await page.waitForLoadState('networkidle')
  }

  /* Not by its role: under an open window a notice is hidden from a screen reader. */
  const noticeOf = (text: string) => page.locator('ol[data-slot="viewport"] > li').filter({ hasText: text })
  const notice = () => noticeOf('Вышла новая версия')
  const button = (name: string) => page.getByRole('button', { name, exact: true })

  async function told(build?: string): Promise<void> {
    await release(page, build)
    await notice().waitFor()
  }

  async function boxOf(target: Locator) {
    const box = await target.boundingBox()
    if (!box) throw new Error('nothing is drawn')
    return { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width }
  }

  describe('what it says', () => {
    test('with not a line in the project: one notice for all rollouts, and the button loads the page', async () => {
      await open('/')
      await told()
      await page.getByText('Закончите начатое и обновите страницу, когда будет удобно.').first().waitFor()
      await page.waitForTimeout(6000)
      expect(await notice().count()).toBe(1)
      await release(page, 'one more')
      await page.waitForTimeout(300)
      expect(await notice().count()).toBe(1)

      const loaded = page.waitForEvent('load')
      await button('Обновить').click()
      await loaded
    })

    test('a mutation is running, though no request is: it waits and loads the page itself', async () => {
      await open('/')
      await told()
      await page.evaluate(() => act.write())
      let loads = 0
      page.on('load', () => (loads += 1))
      await button('Обновить').click()
      await page.getByText('Идёт сохранение. Страница обновится сама, когда оно закончится.').first().waitFor()
      expect(await button('Обновить').count()).toBe(0)
      await page.waitForTimeout(1500)
      expect(loads).toBe(0)

      const loaded = page.waitForEvent('load')
      await page.evaluate(() => act.finish())
      await loaded
    })

    test('the write has failed: what was typed stays, and the button is back', async () => {
      await open('/')
      await told()
      await page.getByLabel('черновик').fill('Черновик')
      const answer = Promise.withResolvers<void>()
      await page.route('**/api/save', async (route) => {
        await answer.promise
        await route.fulfill({ status: 500, json: {} })
      })
      await page.evaluate(() => void act.fail())
      await button('Обновить').click()
      await page.getByText('Идёт сохранение').first().waitFor()
      answer.resolve()
      await button('Обновить').waitFor()
      await page.getByText('Закончите начатое').first().waitFor()
      expect(await notice().count()).toBe(1)
      expect(await page.getByLabel('черновик').inputValue()).toBe('Черновик')
    })

    test('a project that only names what it is writing keeps the notice', async () => {
      await open('/?saving')
      await told()
      await page.evaluate(() => act.busy(true))
      await button('Обновить').click()
      await page.getByText('Идёт сохранение').first().waitFor()
      const loaded = page.waitForEvent('load')
      await page.evaluate(() => act.busy(false))
      await loaded
    })

    test('a project with a notice of its own gets no second one, and its button waits for nothing new', async () => {
      await open('/?own')
      await release(page)
      await page.getByText('Своё уведомление').first().waitFor()
      await page.waitForTimeout(500)
      expect(await page.locator('ol[data-slot="viewport"] > li').count()).toBe(1)
      await page.evaluate(() => act.write())
      const loaded = page.waitForEvent('load')
      await button('Загрузить').click()
      await loaded
    })

    test('switched off it is silent, and the next page is the new build all the same', async () => {
      await open('/', {}, silent)
      await release(page)
      await page.waitForTimeout(1000)
      expect(await page.locator('ol[data-slot="viewport"] > li').count()).toBe(0)
      const loaded = page.waitForEvent('load')
      await page.evaluate(() => void act.go('/form'))
      await loaded
    })
  })

  /* It is to be seen and answered: the same place on every page of every portal, whatever lies under it. */
  describe('where it stands', () => {
    test.each([
      ['/', PHONE],
      ['/', DESK],
      ['/chat', PHONE],
      ['/chat', DESK],
      ['/window', PHONE],
      ['/window', DESK],
      ['/?at=bottom-center', PHONE],
      ['/?at=bottom-center', DESK],
      ['/?at=top-right', DESK],
      ['/?lifted', PHONE],
      ['/?lifted', DESK],
    ] as const)('at the edge, over what is there: %s %o', async (path, viewport) => {
      await open(path, { viewport })
      const styled = () => page.locator('main [style], [data-testid="feed"][style], [role="dialog"][style]').count()
      const before = await styled()
      await told()
      await page.waitForTimeout(1000)
      const { bottom, right } = await boxOf(notice())
      expect({ bottom, right }).toEqual({ bottom: viewport.height - GAP, right: viewport.width - GAP })
      expect(await styled()).toBe(before)
      const loaded = page.waitForEvent('load')
      await notice().getByText('Обновить').click()
      await loaded
    })

    test('it looks the same whatever theme the project has for its toasts', async () => {
      await open('/', { viewport: DESK })
      await told()
      await page.waitForTimeout(600)
      const { left, right } = await boxOf(notice())
      expect(right - left).toBe(384)
      const fontOf = (slot: string) =>
        notice()
          .locator(`[data-slot="${slot}"]`)
          .evaluate((element) => {
            const { fontFamily, fontSize } = getComputedStyle(element)
            return { fontFamily, fontSize }
          })
      const body = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
      expect(await fontOf('title')).toEqual({ fontFamily: body, fontSize: '14px' })
      expect(await fontOf('description')).toEqual({ fontFamily: body, fontSize: '14px' })
      const words = await boxOf(notice().locator('[data-slot="description"]'))
      expect((await boxOf(notice().getByText('Обновить'))).left).toBeLessThan(words.left + 40)
    })

    test.each(['before', 'after'])(
      'Escape closes the window, told %s it was opened, and not the notice',
      async (when) => {
        await open('/window', { viewport: DESK })
        const dialog = page.getByRole('dialog', { name: 'Добавить салон' })
        await dialog.waitFor()
        if (when === 'after') {
          await page.keyboard.press('Escape')
          await dialog.waitFor({ state: 'detached' })
        }
        await told()
        if (when === 'after') await page.evaluate(() => act.window())
        await dialog.waitFor()
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
        await page.keyboard.press('Escape')
        await page.waitForTimeout(600)
        expect(await notice().count()).toBe(1)
        /* Pressed in the notice itself, it is meant for it. */
        await notice().focus()
        await page.keyboard.press('Escape')
        await notice().waitFor({ state: 'detached' })
      },
    )

    test('a notice of the project under the same id stays as well when Escape is pressed elsewhere', async () => {
      await open('/?own=new-version', { viewport: DESK })
      await release(page)
      await noticeOf('Своё уведомление').waitFor()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(600)
      expect(await noticeOf('Своё уведомление').count()).toBe(1)
    })

    test('the toasts of a project that has them elsewhere stand with it in one stack, and go back once it is closed', async () => {
      await open('/?at=bottom-center&lifted', { viewport: DESK })
      await page.evaluate(() => act.tell(0))
      const own = noticeOf('Сохранено')
      await own.waitFor()
      const before = await boxOf(own)
      expect(DESK.height - before.bottom).toBeGreaterThan(GAP + 50)
      await told()
      await page.waitForTimeout(600)
      expect((await boxOf(own)).right).toBe(DESK.width - GAP)
      const { left, right } = await boxOf(notice())
      expect([right, right - left]).toEqual([DESK.width - GAP, 384])
      await notice().locator('[data-slot="close"]').click()
      await notice().waitFor({ state: 'detached' })
      await page.waitForTimeout(600)
      expect(await boxOf(own)).toEqual(before)
    })
  })
})
