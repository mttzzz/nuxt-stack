import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { release, startPortal } from './helpers/portal.ts'

/* A project that has written nothing for a new version, in a production build: what a person reads, and what the notice leaves free. */
setDefaultTimeout(120_000)

declare const act: {
  write: () => void
  finish: () => void
  busy: (value: boolean) => void
  fail: () => Promise<void>
  tell: (duration: number) => void
  go: (path: string) => Promise<void>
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

describe.each(engines)('$name', ({ name: engine, launch }) => {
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

  /** The place where the notice has come to rest: on a busy machine the page is looked at less often. */
  async function restsAt(): Promise<Awaited<ReturnType<typeof boxOf>>> {
    let last = await boxOf(notice())
    for (let still = 0; still < 12;) {
      await page.waitForTimeout(100)
      const now = await boxOf(notice())
      still = now.top === last.top && now.bottom === last.bottom ? still + 1 : 0
      last = now
    }
    return last
  }

  /** Nothing is moved to and fro while the page stands still. */
  async function expectStill(): Promise<void> {
    const changes = await page.evaluate(async () => {
      let count = 0
      const observer = new MutationObserver((records) => (count += records.length))
      observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style'] })
      await new Promise((resolve) => setTimeout(resolve, 1200))
      observer.disconnect()
      return count
    })
    expect(changes).toBe(0)
  }

  /** What a finger would hit in the middle of the element. */
  const isFree = (target: Locator): Promise<boolean> =>
    target.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
    })

  const scrollToEnd = (target: Locator): Promise<void> =>
    target.evaluate(async (element) => {
      let scroller: Element | null = element
      while (
        scroller &&
        !(scroller.scrollHeight > scroller.clientHeight + 1 && getComputedStyle(scroller).overflowY !== 'visible')
      )
        scroller = scroller.parentElement
      ;(scroller ?? document.documentElement).scrollTo({ top: 1e6, behavior: 'instant' })
      await new Promise(requestAnimationFrame)
    })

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

  describe('where it stands', () => {
    test.each([PHONE, DESK])('with nothing under it: where Nuxt UI puts it, %o', async (viewport) => {
      await open('/', { viewport })
      await told()
      const { bottom, right } = await restsAt()
      expect({ bottom, right }).toEqual({ bottom: viewport.height - GAP, right: viewport.width - GAP })
    })

    test.each([PHONE, DESK])(
      'a chat: above the field and the button, and the last message is seen, %o',
      async (viewport) => {
        await open('/chat', { viewport })
        await told()
        const { top, bottom } = await restsAt()
        const field = await boxOf(page.getByLabel('Сообщение'))
        expect(bottom).toBe(field.top - GAP)
        expect(await isFree(button('Отправить'))).toBe(true)
        /* Read to its end, it stays there: a new message is followed only from the end. */
        expect((await boxOf(button('Ответить на 23'))).bottom).toBeLessThan(top)
        const left = await page
          .getByTestId('feed')
          .evaluate((feed) => feed.scrollHeight - feed.clientHeight - feed.scrollTop)
        expect(left).toBeLessThanOrEqual(1)
        await expectStill()
      },
    )

    test('the field of a chat grows with what is typed: the notice goes along, and back', async () => {
      await open('/chat')
      await told()
      const before = await restsAt()
      await page.getByLabel('Сообщение').fill('строка\n'.repeat(12))
      const grown = await restsAt()
      expect(grown.bottom).toBe((await boxOf(page.getByLabel('Сообщение'))).top - GAP)
      expect(grown.bottom).toBeLessThan(before.bottom - 60)
      await page.getByLabel('Сообщение').fill('')
      expect(await restsAt()).toEqual(before)
    })

    test('the field is a box that scrolls in itself: above the box, not over the half of it', async () => {
      await open('/chat?editor')
      await told()
      await page.getByLabel('Сообщение').fill('строка\n'.repeat(20))
      expect((await restsAt()).bottom).toBe(Math.floor((await boxOf(page.getByTestId('box'))).top) - GAP)
    })

    test('a text as tall as the page cannot be stepped over: above the button under it', async () => {
      await open('/sheet')
      await told()
      expect((await restsAt()).bottom).toBe((await boxOf(button('Отправить письмо'))).top - GAP)
    })

    test('a project that has put the notices in the middle: lifted there; at the top of the window: left alone', async () => {
      await open('/chat?at=bottom-center', { viewport: DESK })
      await told()
      const { left, right, bottom } = await restsAt()
      expect([(left + right) / 2, bottom]).toEqual([
        DESK.width / 2,
        (await boxOf(page.getByLabel('Сообщение'))).top - GAP,
      ])
      await page.context().close()

      await open('/tabs?at=top-right')
      await told()
      expect((await restsAt()).top).toBe(GAP)
      expect(await page.locator('[style*="padding-bottom"], [style*="margin-top"]').count()).toBe(0)
    })

    test.each(['flow', 'former', 'mark'])(
      'a map dragged by hand stays under it, and only what stands beside lifts it: %s',
      async (by) => {
        const drag = async (): Promise<number[]> => {
          const bottoms: number[] = []
          for (const step of [0, 1, 2, 3]) {
            await page.evaluate((px) => Reflect.get(globalThis, 'drag')(-px, -px), step * 37)
            bottoms.push((await restsAt()).bottom)
          }
          return bottoms
        }
        await open(`/map?by=${by}&bare`, { viewport: DESK })
        await told()
        expect(await drag()).toEqual(Array.from({ length: 4 }, () => DESK.height - GAP))
        await page.context().close()

        await open(`/map?by=${by}`, { viewport: DESK })
        await told()
        const { top } = await boxOf(button('Ближе'))
        expect(await drag()).toEqual(Array.from({ length: 4 }, () => top - GAP))
        expect([await isFree(button('Ближе')), await isFree(button('Дальше'))]).toEqual([true, true])
      },
    )

    test('a bar of tabs: above it, and the last row scrolls out from under the notice', async () => {
      await open('/tabs')
      await told()
      const { top, bottom } = await restsAt()
      expect(Math.abs(bottom - ((await boxOf(page.getByTestId('bar'))).top - GAP))).toBeLessThanOrEqual(1)
      await scrollToEnd(button('Открыть 30'))
      expect((await boxOf(button('Открыть 30'))).bottom).toBeLessThan(top)
    })

    test.each([40, 11])('a table of %d rows: at the edge, and the button of the last row scrolls out', async (rows) => {
      await open(`/rows?rows=${rows}`)
      const isScrolled = await button('Удалить 1').evaluate((element) => {
        const body = element.closest('[data-slot="body"]')!
        return body.scrollHeight > body.clientHeight
      })
      /* The shorter one ends at the very bottom of the window. */
      expect(isScrolled).toBe(rows === 40)
      expect((await boxOf(button(`Удалить ${rows}`))).bottom).toBeGreaterThan(PHONE.height - 100)
      await told()
      const { top, bottom } = await restsAt()
      expect(bottom).toBe(PHONE.height - GAP)
      await scrollToEnd(button(`Удалить ${rows}`))
      expect((await boxOf(button(`Удалить ${rows}`))).bottom).toBeLessThan(top)
      expect(await isFree(button(`Удалить ${rows}`))).toBe(true)
      await expectStill()
    })

    test.each(['', 'virtual'])(
      'totals stuck to the bottom of a table stay there, and come out with the last row at its end: %s',
      async (how) => {
        for (const viewport of [PHONE, DESK]) {
          await open(`/totals?${how}`, { viewport })
          await told()
          const { top, bottom } = await restsAt()
          expect(bottom).toBe(viewport.height - GAP)
          const totals = page.getByTestId('report').locator('tfoot')
          expect((await boxOf(totals)).bottom).toBeCloseTo(viewport.height, 0)
          const last = page.getByTestId('report').getByRole('cell', { name: '60', exact: true }).last()
          /* Rows that are drawn on the way may be higher than was thought. */
          for (let attempt = 0; attempt < 5; attempt += 1) {
            await scrollToEnd(totals)
            await page.waitForTimeout(150)
          }
          expect((await boxOf(totals)).bottom).toBeLessThan(top)
          expect((await boxOf(last)).bottom).toBeLessThanOrEqual((await boxOf(totals)).top + 1)
          await expectStill()
          if (viewport === PHONE) await page.context().close()
        }
      },
    )

    test('messages that just fit, and rows over a bar of tabs: above the field and the bar, and the last ones scroll out', async () => {
      await open('/chat?messages=12')
      await told()
      const chat = await restsAt()
      expect(chat.bottom).toBe((await boxOf(page.getByLabel('Сообщение'))).top - GAP)
      await scrollToEnd(button('Ответить на 11'))
      expect((await boxOf(button('Ответить на 11'))).bottom).toBeLessThan(chat.top)
      await expectStill()
      await page.context().close()

      await open('/tabs?rows=13')
      await told()
      const { top, bottom } = await restsAt()
      expect(Math.abs(bottom - ((await boxOf(page.getByTestId('bar'))).top - GAP))).toBeLessThanOrEqual(1)
      await scrollToEnd(button('Открыть 13'))
      expect((await boxOf(button('Открыть 13'))).bottom).toBeLessThan(top)
      await expectStill()
    })

    test('buttons that stick to the bottom of a form: above them, they stay, and the last field scrolls out', async () => {
      await open('/form')
      const before = await boxOf(page.getByTestId('submit-bar'))
      await told()
      const { top, bottom } = await restsAt()
      expect(bottom).toBe((await boxOf(button('Сохранить'))).top - GAP)
      expect(await boxOf(page.getByTestId('submit-bar'))).toEqual(before)
      await expectStill()
      const last = page.getByLabel('Поле 20')
      await scrollToEnd(last)
      expect((await boxOf(last)).bottom).toBeLessThan(top)
      expect((await restsAt()).bottom).toBe((await boxOf(button('Сохранить'))).top - GAP)
    })

    test('a window as tall as its content grows by the room: the notice takes its place once', async () => {
      await open('/window')
      const before = await boxOf(page.getByRole('dialog'))
      await page.evaluate(() => {
        const lifts: string[] = []
        Object.assign(globalThis, { lifts })
        const note = () => {
          const lift = document.querySelector<HTMLElement>('ol[data-slot="viewport"]')?.style.transform
          if (lift && lift !== lifts.at(-1)) lifts.push(lift)
          requestAnimationFrame(note)
        }
        requestAnimationFrame(note)
      })
      await told()
      const { bottom } = await restsAt()
      const grown = await boxOf(page.getByRole('dialog'))
      expect(grown.bottom - grown.top).toBeGreaterThan(before.bottom - before.top + 10)
      expect(bottom).toBe(Math.floor((await boxOf(button('Добавить'))).top) - GAP)
      expect(await page.evaluate(() => Reflect.get(globalThis, 'lifts'))).toHaveLength(1)
      await expectStill()
    })

    test('the page changes under a standing notice: each place is its own, and nothing is left behind', async () => {
      await open('/')
      await told()
      await restsAt()
      /* The next page would be loaded in full: the tab has something unsent. */
      await page.evaluate(() => act.write())
      await page.evaluate(() => act.go('/chat'))
      expect((await restsAt()).bottom).toBe((await boxOf(page.getByLabel('Сообщение'))).top - GAP)
      await page.evaluate(() => act.go('/form'))
      await restsAt()
      expect(await isFree(button('Сохранить'))).toBe(true)
      await button('Окно').click()
      await restsAt()
      expect(await isFree(button('Создать'))).toBe(true)
      /* By its cross: the Escape key closes notices too. */
      await page.getByRole('dialog').locator('[data-slot="close"]').click()
      await page.evaluate(() => act.go('/tabs'))
      await restsAt()
      await page.evaluate(() => act.go('/'))
      expect((await restsAt()).bottom).toBe(PHONE.height - GAP)

      await page.evaluate(() => act.go('/rows'))
      await restsAt()
      await notice().locator('[data-slot="close"]').click()
      await notice().waitFor({ state: 'detached' })
      await page.waitForTimeout(400)
      expect(await page.locator('[style*="padding-bottom"], [style*="margin-top"]').count()).toBe(0)
    })

    test('the keyboard of a phone is open: between it and the field nothing, the notice above the field', async () => {
      await open('/chat', { hasTouch: true })
      await told()
      await page.getByLabel('Сообщение').focus()
      const keys = 336
      await page.evaluate((covered) => {
        const height = innerHeight - covered
        Object.defineProperty(visualViewport, 'height', { get: () => height })
        visualViewport!.dispatchEvent(new Event('resize'))
      }, keys)
      await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--view-h') !== '')
      const { top, bottom } = await restsAt()
      const field = await boxOf(page.getByLabel('Сообщение'))
      expect(field.bottom).toBeLessThanOrEqual(PHONE.height - keys)
      expect(bottom).toBe(field.top - GAP)
      expect(top).toBeGreaterThan(0)
    })

    test('any other notice has its one place, a lasting one too, and nothing looks at the page for it', async () => {
      await open('/chat?own')
      const moved = () => page.getByTestId('feed').evaluate(({ scrollTop, scrollHeight }) => [scrollTop, scrollHeight])
      const before = await moved()
      await page.evaluate(() => {
        const look = document.elementsFromPoint.bind(document)
        Object.assign(window, { looks: 0 })
        document.elementsFromPoint = (x, y) => {
          Reflect.set(window, 'looks', Number(Reflect.get(window, 'looks')) + 1)
          return look(x, y)
        }
      })
      await page.evaluate(() => act.tell(0))
      const own = noticeOf('Сохранено')
      await own.waitFor()
      await page.waitForTimeout(800)
      expect((await boxOf(own)).bottom).toBe(PHONE.height - GAP)
      /* Nor the project's own notice of a new version. */
      await release(page)
      await noticeOf('Своё уведомление').waitFor()
      await page.waitForTimeout(800)
      expect((await boxOf(noticeOf('Своё уведомление'))).bottom).toBe(PHONE.height - GAP)
      expect(await moved()).toEqual(before)
      expect(await page.evaluate(() => Reflect.get(window, 'looks'))).toBe(0)
    })

    /* Safari does not fetch ahead: there, and without a CDN, the notice is at the usual place once the files of the build are gone. */
    test.if(engine === 'chromium')(
      'the code of the place is in the browser before the rollout that may take its file away',
      async () => {
        await open('/')
        const ahead = await page.evaluate(async () => {
          const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"][as="script"]')]
          const texts = await Promise.all(links.map(async ({ href }) => (await fetch(href)).text()))
          return texts.some((text) => text.includes('scrollend'))
        })
        expect(ahead).toBe(true)
      },
    )

    test('another notice beside it: one stack above the field; once it is closed, the other is at the usual place', async () => {
      await open('/chat')
      await told()
      await restsAt()
      await page.evaluate(() => act.tell(0))
      const own = noticeOf('Сохранено')
      await own.waitFor()
      const { bottom } = await restsAt()
      const field = (await boxOf(page.getByLabel('Сообщение'))).top
      expect((await boxOf(own)).bottom).toBe(field - GAP)
      expect(bottom).toBe((await boxOf(own)).top - GAP)
      await notice().locator('[data-slot="close"]').click()
      await notice().waitFor({ state: 'detached' })
      await page.waitForTimeout(800)
      expect((await boxOf(own)).bottom).toBe(PHONE.height - GAP)
      expect(await page.locator('[style*="padding-bottom"], [style*="margin-top"]').count()).toBe(0)
      await expectStill()
    })
  })
})
