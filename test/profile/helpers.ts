/* The page of the fixture in a browser: what the tests read of it and what they make its writes do. */
import { afterAll, afterEach, beforeAll, expect } from 'bun:test'

import type axeCore from 'axe-core'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

/** `app/stand.ts` of the fixture, as the tab has it. */
interface Stand {
  controls: Record<string, { fail?: string; hold?: boolean } | undefined>
  calls: unknown[][]
  release: (name: string) => void
  data: {
    phone: string
    about: string
    email: string
    sound: boolean
    chat: string
    lang: string
    telegram: { state: 'off' | 'on' | 'blocked'; account?: string; last?: string }
  }
  found?: 'on' | 'blocked'
  life: number
  verdict: { text: string; isOk: boolean }
}
declare global {
  interface Window {
    stand: Stand
    axe?: typeof axeCore
  }
}

const AXE = await Bun.file(Bun.resolveSync('axe-core/axe.min.js', import.meta.dir)).text()

export interface Opened {
  page: Page
  /** A row of the profile by its id. */
  row: (id: string) => Locator
  dialog: () => Locator
  /** The arguments of every call of a write. */
  calls: (name: string) => Promise<unknown[][]>
  fail: (name: string, words: string | undefined) => Promise<void>
  hold: (name: string) => Promise<void>
  release: (name: string) => Promise<void>
  /** Waits until `read` gives `expected`, then asserts it. */
  until: (read: () => unknown, expected: unknown) => Promise<void>
  /** What has the focus: its accessible words. */
  focused: () => Promise<string>
  violations: () => Promise<string[]>
  sideScroll: () => Promise<number>
  /** Targets a finger would miss: smaller than 40 px in either side. */
  small: (inside: string) => Promise<string[]>
}

export interface Open extends BrowserContextOptions {
  /** Runs on the new page before it goes to the address. */
  before?: (page: Page) => Promise<unknown>
}

export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true }

function opened(page: Page): Opened {
  const stillness = async (): Promise<void> => {
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => {})),
      ),
    )
  }
  return {
    page,
    row: (id) => page.locator(`[data-row="${id}"]`),
    dialog: () => page.getByRole('dialog'),
    calls: (name) =>
      page.evaluate((wanted) => window.stand.calls.filter(([one]) => one === wanted).map(([, ...args]) => args), name),
    fail: (name, words) =>
      page.evaluate(
        ([one, text]) => {
          window.stand.controls[one] = { ...window.stand.controls[one], fail: text }
        },
        [name, words] as const,
      ),
    hold: (name) =>
      page.evaluate((one) => {
        window.stand.controls[one] = { ...window.stand.controls[one], hold: true }
      }, name),
    release: (name) => page.evaluate((one) => window.stand.release(one), name),
    async until(read, expected) {
      for (let turn = 0; turn < 100 && !Bun.deepEquals(await read(), expected); turn += 1) await page.waitForTimeout(50)
      expect(await read()).toEqual(expected)
    },
    focused: () =>
      page.evaluate(() => {
        const element = document.activeElement
        if (!element || element === document.body) return ''
        return (element.getAttribute('aria-label') ?? element.textContent ?? '').trim()
      }),
    async violations() {
      await stillness()
      if (!(await page.evaluate(() => window.axe !== undefined))) await page.evaluate(AXE)
      return page.evaluate(async () => {
        /* Under an open dialog `body` clips to nothing, and axe would call all of it hidden. */
        for (const element of [document.documentElement, document.body]) {
          element.style.setProperty('overflow', 'visible', 'important')
        }
        const found = await window.axe!.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        })
        return found.violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' | ')}`)
      })
    },
    sideScroll: () => page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth),
    async small(inside) {
      await stillness()
      return page.evaluate((root) => {
        /* A switch and a radio are pressed by their labelled line, not by their own circle. */
        const targets = [
          ...document.querySelectorAll<HTMLElement>(
            `${root} :is(button, a[href], input, textarea, [role=combobox], [role=switch], [role=radio])`,
          ),
        ].map((element) =>
          element.getAttribute('role') === 'switch'
            ? element.closest('label')!
            : element.getAttribute('role') === 'radio'
              ? element.closest<HTMLElement>('[data-slot=item]')!
              : element,
        )
        return targets
          .filter((element) => element.checkVisibility({ visibilityProperty: true }) && element.ariaHidden !== 'true')
          .flatMap((element) => {
            const { width, height } = element.getBoundingClientRect()
            return width >= 39.5 && height >= 39.5
              ? []
              : [`${element.getAttribute('aria-label') ?? element.textContent?.trim()}: ${width}×${height}`]
          })
      }, inside)
    },
  }
}

/** A browser of one engine for a `describe`: every page it opens is closed after its test, which fails on an error of the page. */
export function browsing(launch: () => Promise<Browser>): (url: string, options?: Open) => Promise<Opened> {
  let browser: Browser
  const contexts: BrowserContext[] = []
  const failures: string[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()))
    expect(failures.splice(0)).toEqual([])
  })
  return async (url, { before, ...options } = {}) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: 'ru-RU',
      colorScheme: 'light',
      ...options,
    })
    contexts.push(context)
    const page = await context.newPage()
    page.on('pageerror', (error) => failures.push(error.message))
    await before?.(page)
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { level: 1 }).waitFor()
    return opened(page)
  }
}
