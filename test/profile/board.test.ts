import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type axeCore from 'axe-core'
import type { Browser, BrowserContext, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { type BoardStand, startBoardStand } from './board.stand.ts'

/* The board of `/profile` in a production build of a portal: `?portal=` is one of the invented portals of the fixture. */
setDefaultTimeout(120_000)

let stand: BoardStand

beforeAll(async () => {
  stand = await startBoardStand()
}, 600_000)
afterAll(() => stand.stop())

const axe = await Bun.file(Bun.resolveSync('axe-core/axe.min.js', import.meta.dir)).text()
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAIAAAD/gAIDAAAA30lEQVR4nO3QQQ3AIADAwIF+RGEBg/jglXQK+mnn7DPnOV9rB6xpBGwjYBsB2wjYRsA2ArYRsI2AbQRsI2AbAdsI2EbANgK2EbCNgG0EbCNgGwHbCNhGwDYCthGwjYBtBGwjYBsB2wjYRsA2ArYRsI2AbQRsI2AbAdsI2EbANgK2EbCNgG0EbCNgGwHbCNhGwDYCthGwjYBtBGwjYBsB2wjYRsA2ArYRsI2AbQRsI2AbAdsI2EbANgK2EbCNgG0EbCNgGwHbCNhGwDYCthGwjYBtBGwjYBsB2wjY5gFrBwF4bjPXJwAAAABJRU5ErkJggg==',
  'base64',
)

interface Write {
  name: string
  args: unknown[]
}

interface Box {
  id: string
  left: number
  top: number
  width: number
  height: number
}

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let failures: string[]

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    /* What the closing itself cuts off is no failure of the page. */
    const met = [...failures]
    await context.close()
    expect(met).toEqual([])
  })

  interface Open {
    width?: number
    height?: number
    colorScheme?: 'light' | 'dark'
    isTouch?: boolean
    /** Scripts of the page before its own. */
    before?: string
    stand?: () => void
  }
  const board = (): Locator => page.locator('[data-nuxt-stack-profile]')
  const ready = (): Promise<void> => board().locator('[data-profile-item].absolute').first().waitFor()
  async function open(path = '/?portal=money', options: Open = {}): Promise<void> {
    stand.reset()
    options.stand?.()
    failures = []
    context = await browser.newContext({
      viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
      locale: 'ru-RU',
      colorScheme: options.colorScheme ?? 'light',
      ...(options.isTouch && { hasTouch: true }),
    })
    if (options.before) await context.addInitScript(options.before)
    page = await context.newPage()
    /* «Load failed» of WebKit names neither the address nor the place. */
    const cut: string[] = []
    page.on('requestfailed', (request) => cut.push(`${request.method()} ${new URL(request.url()).pathname}`))
    page.on('pageerror', (error) =>
      failures.push(error.message.endsWith('Load failed') ? `${error.message}: ${cut.join(', ')}` : error.message),
    )
    await page.goto(`${stand.origin}${path}`)
    await ready()
  }

  const tile = (id: string): Locator => page.locator(`[data-profile-tile="${id}"]`)
  const opener = (id: string): Locator => tile(id).getByRole('button', { name: /: открыть$/u })
  const chat = (): Locator => page.locator('[data-profile-chat]')
  const head = (): Locator => board().locator('section[aria-label="Вы на портале"]')
  const dialog = (): Locator => page.getByRole('dialog')
  const focused = (locator: Locator): Promise<boolean> =>
    locator.evaluate((element) => element === document.activeElement)
  /* Safari does not focus a button that is pressed: the focus goes to what can take it around, the board itself. The engines of the
     tests focus the button, so the press is made the Safari way by hand. */
  async function pressAsSafari(button: Locator): Promise<void> {
    await board().focus()
    await button.evaluate((element) => element.addEventListener('mousedown', (event) => event.preventDefault()))
    await button.click()
  }
  const sectionOf = (): string | null => new URL(page.url()).searchParams.get('section')
  const writes = (): Promise<unknown[][]> =>
    page.evaluate(() => {
      const fixture: { writes: Write[] } = Reflect.get(globalThis, 'fixture')
      return fixture.writes.filter(({ name }) => !name.startsWith('opened')).map(({ name, args }) => [name, ...args])
    })
  const refuse = (): Promise<void> =>
    page.evaluate(() => {
      const fixture: { isFailing: boolean } = Reflect.get(globalThis, 'fixture')
      fixture.isFailing = true
    })
  async function until(read: () => Promise<unknown>, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 100 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }
  const still = async (): Promise<void> => {
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => {})),
      ),
    )
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  /* Where everything of the board stands, in its own coordinates. */
  const boxes = (): Promise<Box[]> =>
    board().evaluate((root) => {
      const base = root.getBoundingClientRect()
      return [...root.querySelectorAll<HTMLElement>('[data-profile-item]')].map((item) => {
        const box = item.getBoundingClientRect()
        return {
          id: item.dataset.profileItem!,
          left: Math.round(box.left - base.left),
          top: Math.round(box.top - base.top),
          width: Math.round(box.width),
          height: Math.round(box.height),
        }
      })
    })
  /* Pairs of things that lie on each other. */
  const overlaps = (all: Box[]): string[] =>
    all.flatMap((one, at) =>
      all
        .slice(at + 1)
        .filter(
          (other) =>
            one.left + one.width > other.left &&
            other.left + other.width > one.left &&
            one.top + one.height > other.top &&
            other.top + other.height > one.top,
        )
        .map((other) => `${one.id} ${other.id}`),
    )
  async function violations(): Promise<string[]> {
    await still()
    if (!(await page.evaluate('Boolean(globalThis.axe)'))) await page.evaluate(axe)
    return page.evaluate(async () => {
      for (const element of [document.documentElement, document.body])
        element.style.setProperty('overflow', 'visible', 'important')
      const checks: typeof axeCore = Reflect.get(globalThis, 'axe')
      const found = await checks.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      })
      return found.violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' | ')}`)
    })
  }

  describe('opening a section', () => {
    test('a press on a tile writes it into the address; the cross closes it and the focus goes back', async () => {
      await open()
      await opener('devices').click()
      await dialog().waitFor()
      expect(sectionOf()).toBe('devices')
      expect(await dialog().textContent()).toContain('Где вы вошли')
      await dialog().getByRole('button', { name: 'Закрыть' }).click()
      await dialog().waitFor({ state: 'detached' })
      expect(sectionOf()).toBeNull()
      await until(() => focused(opener('devices')), true)
    })

    test('by keyboard: Enter opens, Escape closes, the focus returns', async () => {
      await open()
      await opener('notify').focus()
      await page.keyboard.press('Enter')
      await dialog().waitFor()
      await until(() => dialog().evaluate((box) => box.contains(document.activeElement)), true)
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      await until(() => focused(opener('notify')), true)
    })

    test('an address opens the section; a press beside it closes it and stays on the page', async () => {
      await open('/?portal=money&section=notify&row=telegram')
      await dialog().waitFor()
      expect(await dialog().textContent()).toContain('Уведомления')
      await still()
      await page.mouse.click(5, 5)
      await dialog().waitFor({ state: 'detached' })
      expect(sectionOf()).toBeNull()
      expect(new URL(page.url()).searchParams.get('portal')).toBe('money')
      await until(() => focused(opener('notify')), true)
    })

    test('Back closes the section and stays on the profile; closing takes that step back', async () => {
      await open()
      await opener('devices').click()
      await dialog().waitFor()
      await page.goBack()
      await dialog().waitFor({ state: 'detached' })
      expect(sectionOf()).toBeNull()
      expect(await board().isVisible()).toBe(true)
      await until(() => focused(opener('devices')), true)
      await opener('devices').click()
      await dialog().getByRole('button', { name: 'Закрыть' }).click()
      await dialog().waitFor({ state: 'detached' })
      /* Nothing is left of the two openings: one more step back leaves the page. */
      await page.goBack()
      expect(page.url()).toBe('about:blank')
    })

    test('a section is told it is open, once at each opening', async () => {
      await open()
      const opened = (): Promise<number> =>
        page.evaluate(() => {
          const fixture: { writes: Write[] } = Reflect.get(globalThis, 'fixture')
          return fixture.writes.filter(({ name }) => name === 'opened-devices').length
        })
      expect(await opened()).toBe(0)
      await opener('devices').click()
      await dialog().waitFor()
      expect(await opened()).toBe(1)
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      await opener('devices').click()
      await dialog().waitFor()
      expect(await opened()).toBe(2)
    })

    /* The profile with another page of the portal behind it: a closing that takes two steps back lands there. */
    async function openFromAPage(path = '/?portal=money', options: Open = {}): Promise<void> {
      await open(path, options)
      await page.goto(`${stand.origin}/notices?portal=money`)
      await page.goto(`${stand.origin}${path}`)
      await ready()
    }
    const where = (): string => new URL(page.url()).pathname

    test('a tap beside the drawer closes it with one step, and the person stays on the profile', async () => {
      await openFromAPage('/?portal=money', { width: 390, height: 844, isTouch: true })
      await opener('plan').click()
      await dialog().waitFor()
      await still()
      /* Linux WebKit makes no click of a tap on an element with no handler of its own: there the press is a mouse's. */
      if (engine === 'webkit') await page.mouse.click(195, 6)
      else await page.touchscreen.tap(195, 6)
      await dialog().waitFor({ state: 'detached' })
      expect([where(), sectionOf()]).toEqual(['/', null])
      await page.goBack()
      expect(where()).toBe('/notices')
    })

    test('two closings at once take one step back', async () => {
      await openFromAPage()
      await opener('devices').click()
      await dialog().waitFor()
      await dialog()
        .getByRole('button', { name: 'Закрыть' })
        .evaluate((cross) => {
          if (!(cross instanceof HTMLElement)) return
          cross.click()
          cross.click()
        })
      await dialog().waitFor({ state: 'detached' })
      expect(where()).toBe('/')
      await page.goBack()
      expect(where()).toBe('/notices')
    })

    test('after a link to a section that is not there, Back from a tile still returns to the profile', async () => {
      await openFromAPage('/?portal=money&section=gone')
      expect(await dialog().count()).toBe(0)
      await opener('devices').click()
      await dialog().waitFor()
      await page.goBack()
      await dialog().waitFor({ state: 'detached' })
      expect([where(), sectionOf()]).toEqual(['/', null])
    })

    test('a section that vanishes while open is closed, and does not open by itself when it comes back', async () => {
      await openFromAPage()
      await opener('devices').click()
      await dialog().waitFor()
      const take = (isGone: boolean): Promise<void> =>
        page.evaluate((gone) => {
          const portal: { sections: { id: string }[] } = Reflect.get(globalThis, 'portal')
          const kept: { id: string }[] = Reflect.get(globalThis, 'kept') ?? portal.sections
          Reflect.set(globalThis, 'kept', kept)
          portal.sections = gone ? kept.filter(({ id }) => id !== 'devices') : kept
        }, isGone)
      await take(true)
      await dialog().waitFor({ state: 'detached' })
      await until(async () => sectionOf(), null)
      await take(false)
      await opener('devices').waitFor()
      await still()
      expect(await dialog().count()).toBe(0)
      await page.goBack()
      expect(where()).toBe('/notices')
    })

    test('a section that has lost its last chip is closed: there is nothing in it any more', async () => {
      await open('/?portal=shipping')
      await opener('remembered').click()
      const crosses = dialog().getByRole('button', { name: /^Убрать/u })
      await until(() => crosses.count(), 3)
      for (const left of [2, 1, 0]) {
        await crosses.first().click()
        await until(() => crosses.count(), left)
      }
      await dialog().waitFor({ state: 'detached' })
      await until(async () => sectionOf(), null)
      expect(await opener('remembered').count()).toBe(0)
    })

    test('a section whose code did not come says so, and frees the address for another press', async () => {
      await open()
      await page.waitForLoadState('networkidle')
      await page.route('**/_nuxt/**', (route) => route.abort('connectionreset'))
      await opener('devices').click()
      await board().getByRole('alert').filter({ hasText: 'Не открылось' }).waitFor()
      await until(async () => sectionOf(), null)
    })

    test('a write that fails after its section is closed is said in a notice', async () => {
      await open('/?portal=money&delay=4000&fail')
      await opener('notify').click()
      await dialog().getByRole('switch', { name: 'Долгий ответ готов' }).click()
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      await page.locator('li').filter({ hasText: 'Долгий ответ готов' }).filter({ hasText: 'Не сохранилось' }).waitFor()
    })

    test('a phone opens a drawer that Escape closes', async () => {
      await open('/?portal=money', { width: 390, height: 844, isTouch: true })
      await opener('plan').click()
      await dialog().waitFor()
      expect(await page.locator('[data-slot="handle"]').count()).toBe(1)
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      await until(() => focused(opener('plan')), true)
    })
  })

  describe('accounts', () => {
    test('the switch shows the figures of the chosen account, on the tile and in the section', async () => {
      await open()
      await tile('plan').getByRole('tab', { name: 'ООО «Пример»' }).click()
      await until(async () => (await tile('plan').textContent())?.includes('1 204,60'), true)
      await opener('plan').click()
      await dialog().waitFor()
      expect(await dialog().textContent()).toContain('Это настройки аккаунта')
      expect(await dialog().textContent()).toContain('1 204,60 BYN · платит компания')
      await dialog().getByRole('tab', { name: 'Личный аккаунт' }).click()
      await until(async () => (await dialog().textContent())?.includes('Активна до 19 января 2027'), true)
      await page.keyboard.press('Escape')
      await until(async () => (await tile('plan').textContent())?.includes('37,42'), true)
    })

    test('what was begun for one account is not written to another', async () => {
      await open('/?portal=firms&delay=700')
      const orders = tile('orders')
      await orders.getByRole('button', { name: 'Указать телефон для курьера' }).click()
      await orders.getByRole('textbox', { name: 'Телефон для курьера' }).fill('12 34')
      const toggle = orders.getByRole('switch', { name: 'Сообщать о доставке' })
      await toggle.click()
      await toggle.click()
      await orders.getByRole('tab', { name: 'Фирма' }).click()
      await until(() => orders.getByRole('textbox').count(), 0)
      await until(writes, [
        ['own-sms', false],
        ['own-sms', true],
      ])
    })
  })

  describe('on the tile itself', () => {
    test('a switch answers at once; a refused one goes back with words', async () => {
      await open()
      const toggle = tile('notify').getByRole('switch', { name: 'Партия картинок готова' })
      await toggle.click()
      await until(() => toggle.getAttribute('aria-checked'), 'false')
      expect(await writes()).toEqual([['batch', false]])
      await refuse()
      await toggle.click()
      await tile('notify').getByRole('alert').waitFor()
      expect(await toggle.getAttribute('aria-checked')).toBe('false')
    })

    test('a missing value is typed right there and the tile stays where it was', async () => {
      await open('/?portal=offers')
      const before = await boxes()
      await tile('buyer').getByRole('button', { name: 'Указать телефон' }).click()
      const field = tile('buyer').getByRole('textbox', { name: 'Телефон' })
      /* The field takes the focus a tick after it appears. */
      await until(() => focused(field), true)
      expect(await tile('buyer').getByRole('button', { name: 'Сохранить' }).isDisabled()).toBe(true)
      await field.fill('+375 29 111-11-11')
      await field.press('Enter')
      await until(async () => (await tile('buyer').textContent())?.includes('Телефон не указан'), false)
      expect(await writes()).toEqual([['phone', '+375 29 111-11-11']])
      await until(() => focused(opener('buyer')), true)
      const after = await boxes()
      expect(after.map(({ id, left }) => [id, left])).toEqual(before.map(({ id, left }) => [id, left]))
      expect(after.find(({ id }) => id === 'buyer')?.top).toBe(before.find(({ id }) => id === 'buyer')!.top)
    })

    test('a refused value stays typed, with words', async () => {
      await open('/?portal=offers&fail')
      await tile('buyer').getByRole('button', { name: 'Указать телефон' }).click()
      const field = tile('buyer').getByRole('textbox', { name: 'Телефон' })
      await field.fill('+375 29 222-22-22')
      await field.press('Enter')
      await tile('buyer').getByRole('alert').waitFor()
      expect(await field.inputValue()).toBe('+375 29 222-22-22')
    })

    test('a messenger not connected opens its window', async () => {
      await open('/?portal=shipping')
      await tile('notify').getByRole('button', { name: 'Подключить' }).click()
      await dialog().waitFor()
      expect(await dialog().textContent()).toContain('Подключить Telegram')
    })

    test('a long text on a tile is said, not cut', async () => {
      await open('/?portal=firms')
      await tile('orders').getByRole('button', { name: 'Указать телефон для курьера' }).click()
      const field = tile('orders').getByRole('textbox', { name: 'Телефон для курьера' })
      await field.fill('1'.repeat(25))
      expect(await field.inputValue()).toHaveLength(25)
      await tile('orders').getByRole('alert').filter({ hasText: 'Слишком длинно: 25 из 20' }).waitFor()
      await field.press('Enter')
      expect(await writes()).toEqual([])
    })

    test('a field typed on a tile survives its section being read anew', async () => {
      await open('/?portal=firms')
      await tile('orders').getByRole('button', { name: 'Указать телефон для курьера' }).click()
      const field = tile('orders').getByRole('textbox', { name: 'Телефон для курьера' })
      await field.fill('12 34')
      const load = (isLoading: boolean): Promise<void> =>
        page.evaluate((now) => {
          const portal: { sections: { isLoading?: boolean }[] } = Reflect.get(globalThis, 'portal')
          portal.sections[0]!.isLoading = now
        }, isLoading)
      await load(true)
      await still()
      expect(await field.inputValue()).toBe('12 34')
      await load(false)
      await still()
      expect(await field.inputValue()).toBe('12 34')
    })

    test('a late save does not close the field on a tile opened again', async () => {
      await open('/?portal=firms&delay=800')
      const press = (): Promise<void> =>
        tile('orders').getByRole('button', { name: 'Указать телефон для курьера' }).click()
      const field = tile('orders').getByRole('textbox', { name: 'Телефон для курьера' })
      await press()
      await field.fill('12 34')
      await field.press('Enter')
      await field.press('Escape')
      await press()
      await field.fill('99 99')
      /* The first write has ended: the portal's delay is over. */
      await page.waitForTimeout(1200)
      expect(await field.inputValue()).toBe('99 99')
    })

    test('a messenger whose window did not come says so', async () => {
      await open('/?portal=shipping')
      await page.waitForLoadState('networkidle')
      await page.route('**/_nuxt/**', (route) => route.abort('connectionreset'))
      await tile('notify').getByRole('button', { name: 'Подключить' }).click()
      await tile('notify').getByRole('alert').filter({ hasText: 'Не открылось' }).waitFor()
    })

    test('a bot still stopped on return takes no focus, and a failed read says nothing', async () => {
      await open('/?portal=certs')
      await tile('notify').getByRole('link', { name: 'Открыть Telegram' }).waitFor()
      const answers = (isLost: boolean): Promise<void> =>
        page.evaluate((lost) => {
          const portal: { sections: { id: string; rows: { kind: string; refresh?: () => Promise<void> }[] }[] } =
            Reflect.get(globalThis, 'portal')
          const row = portal.sections.find(({ id }) => id === 'notify')!.rows.find(({ kind }) => kind === 'telegram')!
          row.refresh = async () => {
            Reflect.set(globalThis, 'reads', Number(Reflect.get(globalThis, 'reads') ?? 0) + 1)
            if (lost) throw new Error('offline')
          }
        }, isLost)
      const reads = (): Promise<number> => page.evaluate(() => Number(Reflect.get(globalThis, 'reads') ?? 0))
      await answers(false)
      /* The person comes back from the Telegram program: the tab was seen all along. */
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await until(reads, 1)
      await still()
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
      await answers(true)
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await until(reads, 2)
      await still()
      expect(await tile('notify').getByRole('alert').count()).toBe(0)
    })

    test('a stopped bot is a link to it, and the state is read again on return', async () => {
      await open('/?portal=certs')
      const link = tile('notify').getByRole('link', { name: 'Открыть Telegram' })
      expect(await link.getAttribute('href')).toBe('https://t.me/example_bot')
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await until(async () => (await tile('notify').textContent())?.includes('Telegram подключён'), true)
      expect(await writes()).toEqual([['telegram-refresh']])
      expect(await link.count()).toBe(0)
    })
  })

  describe('the head', () => {
    test('the name is changed in the heading itself; Escape gives up', async () => {
      await open()
      await head()
        .getByRole('button', { name: /Изменить имя/u })
        .click()
      const field = head().getByRole('textbox', { name: 'Имя' })
      await field.fill('Анна Смирнова')
      await field.press('Escape')
      expect(await head().getByRole('heading').textContent()).toContain('Анна Ковалёва')
      expect(await writes()).toEqual([])
      await head()
        .getByRole('button', { name: /Изменить имя/u })
        .click()
      await field.fill('Анна Смирнова')
      await field.press('Enter')
      await until(async () => (await head().getByRole('heading').textContent())?.includes('Анна Смирнова'), true)
      expect(await writes()).toEqual([['naming', { name: 'Анна Смирнова' }]])
      expect(await focused(head().getByRole('button', { name: /Изменить имя/u }))).toBe(true)
    })

    test('a refused name stays typed, with words', async () => {
      await open('/?portal=money&fail')
      await head()
        .getByRole('button', { name: /Изменить имя/u })
        .click()
      const field = head().getByRole('textbox', { name: 'Имя' })
      await field.fill('Анна Смирнова')
      await field.press('Enter')
      await head().getByRole('alert').waitFor()
      expect(await field.inputValue()).toBe('Анна Смирнова')
    })

    test('a long name is said, not cut', async () => {
      await open()
      await head()
        .getByRole('button', { name: /Изменить имя/u })
        .click()
      const field = head().getByRole('textbox', { name: 'Имя' })
      await field.fill('я'.repeat(61))
      expect(await field.inputValue()).toHaveLength(61)
      await head().getByRole('alert').filter({ hasText: 'Слишком длинно: 61 из 60' }).waitFor()
      await field.press('Enter')
      expect(await writes()).toEqual([])
    })

    test('a late save does not close the name opened again', async () => {
      await open('/?portal=money&delay=800')
      const press = (): Promise<void> =>
        head()
          .getByRole('button', { name: /Изменить имя/u })
          .click()
      const field = head().getByRole('textbox', { name: 'Имя' })
      await press()
      await field.fill('Анна Смирнова')
      await field.press('Enter')
      await field.press('Escape')
      await press()
      await field.fill('Анна Орлова')
      const applied = (): Promise<string> =>
        page.evaluate(() => {
          const portal: { person: { name: string } } = Reflect.get(globalThis, 'portal')
          return portal.person.name
        })
      await until(applied, 'Анна Смирнова')
      await still()
      expect(await field.inputValue()).toBe('Анна Орлова')
    })

    test('a picture is changed or taken away from the camera button', async () => {
      await open()
      await head().getByRole('button', { name: 'Фото: изменить или убрать' }).click()
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('menuitem', { name: 'Изменить фото' }).click()
      await (await chooser).setFiles({ name: 'face.png', mimeType: 'image/png', buffer: PNG })
      await dialog().getByRole('application', { name: 'Кадрирование фото' }).waitFor()
      await dialog().getByRole('button', { name: 'Сохранить' }).click()
      await dialog().waitFor({ state: 'detached' })
      expect(stand.api.writes).toEqual(['PUT /api/avatars/mine'])
      expect(await head().locator('img').getAttribute('src')).toStartWith('/api/avatars/')
      await head().getByRole('button', { name: 'Фото: изменить или убрать' }).click()
      await page.getByRole('menuitem', { name: 'Убрать фото' }).click()
      await dialog().getByRole('button', { name: 'Убрать', exact: true }).click()
      await dialog().waitFor({ state: 'detached' })
      await head().getByRole('button', { name: 'Загрузить фото' }).waitFor()
    })

    test('without a picture «Загрузить фото» asks for a file', async () => {
      await open('/?portal=offers')
      const chooser = page.waitForEvent('filechooser')
      await head().getByRole('button', { name: 'Загрузить фото' }).click()
      await (await chooser).setFiles({ name: 'face.png', mimeType: 'image/png', buffer: PNG })
      await dialog().getByRole('application', { name: 'Кадрирование фото' }).waitFor()
    })

    describe('a person without a name', () => {
      const heading = async (): Promise<string> => (await head().getByRole('heading').innerText()).trim()
      const times = async (words: string): Promise<number> => (await head().innerText()).split(words).length - 1

      test('is invited to give one: the address stands once, the letters are of it', async () => {
        await open('/?portal=offers&nameless')
        expect(await heading()).toBe('Добавьте имя')
        expect(await times('igor.orlov@example.com')).toBe(1)
        expect(await head().innerText()).toContain('IO')
        await head().getByRole('button', { name: 'Добавьте имя' }).click()
        await until(() => focused(head().getByRole('textbox', { name: 'Имя' })), true)
        await context.close()
        await open('/?portal=money&nameless')
        expect(await heading()).toBe('Добавьте имя')
        expect(await times('anna.kovaleva@example.com')).toBe(1)
      })

      test('where a name is not given here, the address is the heading, said once with why it stays', async () => {
        await open('/?portal=report&nameless')
        const address = await heading()
        expect(address).toContain('@example.com')
        expect(await times(address)).toBe(1)
        /* Its lines, by the places of its letters. */
        const lines = await head()
          .getByRole('heading')
          .evaluate((element) => {
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
            const found = new Map<number, string>()
            for (let node = walker.nextNode(); node; node = walker.nextNode())
              for (const [at, letter] of (node.textContent ?? '').split('').entries()) {
                const range = document.createRange()
                range.setStart(node, at)
                range.setEnd(node, at + 1)
                const { top, width } = range.getBoundingClientRect()
                if (width > 0) found.set(Math.round(top), (found.get(Math.round(top)) ?? '') + letter)
              }
            return [...found.values()]
          })
        expect(lines).toEqual(['dmitry.sidorov', '@example.com'])
        await context.close()
        await open('/?portal=money&nameless&visit')
        expect(await heading()).toBe('anna.kovaleva@example.com')
        expect(await times('anna.kovaleva@example.com')).toBe(1)
      })
    })

    test('a long surname does not break in the middle on a phone', async () => {
      const surname = 'Константинопольская'
      for (const width of [375, 390, 414]) {
        await open(`/?portal=money&surname=${surname}`, { width, height: 844 })
        const lines = await head()
          .getByRole('heading')
          .evaluate((heading, word) => {
            const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
            /* Vue leaves empty nodes of its own between the words. */
            while (walker.nextNode() && !walker.currentNode.textContent!.startsWith(word));
            const range = document.createRange()
            range.setStart(walker.currentNode, 0)
            range.setEnd(walker.currentNode, word.length)
            return new Set(Array.from(range.getClientRects(), ({ top }) => Math.round(top))).size
          }, surname)
        expect([width, lines]).toEqual([width, 1])
        if (width !== 414) await context.close()
      }
    })

    test.each(['shipping', 'certs'])(
      'in a narrow head of %s the pencil of a fact stays on the line of its value',
      async (portal) => {
        for (const width of [320, 344, 360, 375, 390, 414]) {
          await open(`/?portal=${portal}`, { width, height: 844 })
          /* A portal's own font may be wider. */
          await page.addStyleTag({ content: '[data-nuxt-stack-profile] { letter-spacing: 0.4px }' })
          const dropped = await head().evaluate((element) =>
            [...element.querySelectorAll<HTMLElement>('[data-row]')]
              .filter((fact) => {
                const words = fact.querySelector('button .whitespace-pre-line')
                if (!words) return false
                const range = document.createRange()
                range.selectNodeContents(words)
                const icon = fact.querySelector('button svg, button .iconify')!
                return icon.getBoundingClientRect().top >= range.getBoundingClientRect().bottom - 2
              })
              .map((fact) => fact.dataset.row),
          )
          const over = await head().evaluate((element) => element.scrollWidth - element.clientWidth)
          expect([width, dropped, over]).toEqual([width, [], 0])
          if (width !== 414) await context.close()
        }
      },
    )

    describe('an address that names a fact of the head', () => {
      const field = (): Locator => head().getByRole('textbox', { name: 'Телефон' })
      const fact = (): Locator => head().locator('[data-row=phone]')
      const isLit = (): Promise<boolean> =>
        fact().evaluate((element) => getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)')

      test('one the portal needs and does not have is typed at once, and only once', async () => {
        await open('/?portal=shipping&phoneless&row=phone', { width: 390, height: 500 })
        await until(() => focused(field()), true)
        await field().fill('+375 29 111-11-11')
        await field().press('Enter')
        await field().waitFor({ state: 'detached' })
        expect(await fact().innerText()).toContain('+375 29 111-11-11')
        await context.close()
        await open('/?portal=shipping&phoneless&row=phone')
        await field().press('Escape')
        await field().waitFor({ state: 'detached' })
        await opener('devices').or(opener('security')).first().click()
        await dialog().waitFor()
        await page.goBack()
        await dialog().waitFor({ state: 'detached' })
        await page.waitForTimeout(400)
        expect(await field().count()).toBe(0)
      })

      test('one that is known is lit and not opened; a visit types nothing', async () => {
        await open('/?portal=shipping&row=phone')
        await until(isLit, true)
        expect(await field().count()).toBe(0)
        await until(isLit, false)
        await context.close()
        await open('/?portal=shipping&phoneless&visit&row=phone')
        await until(isLit, true)
        expect(await field().count()).toBe(0)
      })
    })

    test.each(['gate', 'shipping', 'money'])(
      'the form of the name of %s keeps clear of «Выйти», also for a press that comes twice',
      async (portal) => {
        const exit = (): Locator => head().getByRole('button', { name: 'Выйти' })
        for (const width of [320, 360, 390, 414, 480, 600, 768, 1024, 1280]) {
          await open(`/?portal=${portal}`, { width })
          const corner = (await exit().boundingBox())!
          await head()
            .getByRole('button', { name: /Изменить имя/u })
            .click()
          await until(() => exit().count(), 0)
          const under = await head()
            .locator('form')
            .evaluate((form, { x, y, width: wide, height }) => {
              const controls = [...form.querySelectorAll('input, button')]
              return controls
                .filter((one) => {
                  const box = one.getBoundingClientRect()
                  const isOver = box.right > x && box.left < x + wide && box.bottom > y && box.top < y + height
                  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
                  return isOver || !one.contains(at)
                })
                .map((one) => one.getAttribute('aria-label') ?? one.textContent)
            }, corner)
          expect([width, under]).toEqual([width, []])
          await head().getByRole('button', { name: 'Сохранить' }).dblclick()
          await exit().waitFor()
          expect(await writes()).toEqual([])
          if (width !== 1280) await context.close()
        }
      },
    )

    test('«Выйти» calls the portal', async () => {
      await open('/?portal=gate')
      await head().getByRole('button', { name: 'Выйти' }).click()
      await until(writes, [['exit']])
    })
  })

  describe('an «enter as» visit', () => {
    test.each(['money', 'offers', 'certs'])('everything of %s is read and nothing changed', async (portal) => {
      await open(`/?portal=${portal}&visit`)
      await board().getByText('Вы вошли как этот человек').waitFor()
      for (const role of ['switch', 'textbox', 'combobox', 'tab'] as const)
        expect(await board().getByRole(role).count()).toBe(0)
      /* A tile opens what there is to read, and the chat: nothing else is a button. */
      const names = await board()
        .getByRole('button')
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent))
      expect(names.filter((name) => !/: открыть/u.test(name ?? ''))).toEqual([])
      await opener(portal === 'offers' ? 'buyer' : 'notify').click()
      await dialog().waitFor()
      expect(await dialog().getByRole('switch').count()).toBe(0)
    })
  })

  describe('the chat', () => {
    test('shows the last lines and what is new, and a press anywhere opens the panel', async () => {
      await open()
      await chat().getByText('Готово: теперь партию можно скачать одним архивом').waitFor()
      expect(await chat().textContent()).toContain('1 новое')
      expect(await chat().locator('li').count()).toBe(3)
      await chat()
        .getByRole('button', { name: /^Чат с поддержкой: открыть/u })
        .click({ position: { x: 20, y: 20 } })
      await dialog().waitFor()
      await dialog().getByRole('textbox', { name: 'Сообщение' }).waitFor()
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      await chat().getByRole('button', { name: 'Написать поддержке' }).click()
      await dialog().getByRole('textbox', { name: 'Сообщение' }).waitFor()
    })

    test('keeps its height while it loads, and nothing moves when it has', async () => {
      const gate = Promise.withResolvers<void>()
      await open('/?portal=money', { stand: () => void (stand.api.hold = gate.promise) })
      await chat().getByRole('status').waitFor()
      const before = await boxes()
      gate.resolve()
      await chat().getByText('Готово: теперь партию можно скачать одним архивом').waitFor()
      await still()
      expect(await boxes()).toEqual(before)
    })

    test('its place is kept from the start: a board drawn after the page lays its tiles out the same', async () => {
      await open()
      await chat().locator('li').first().waitFor()
      await still()
      const usual = await boxes()
      await context.close()
      await open('/?portal=money&late')
      await chat().locator('li').first().waitFor()
      await still()
      expect(await boxes()).toEqual(usual)
    })

    test('a connection on a narrow tile: the account alone, on a wide one with the last message', async () => {
      const last = (): Locator => tile('notify').getByText('дошло вчера')
      await open()
      await last().waitFor()
      await page.setViewportSize({ width: 300, height: 844 })
      await until(() => last().isVisible(), false)
      expect(await tile('notify').getByText('@anna_k').isVisible()).toBe(true)
    })

    test('a board without `chat` asks nothing of the conversation', async () => {
      const asked: string[] = []
      await open('/?portal=gate')
      page.on('request', (request) => asked.push(new URL(request.url()).pathname))
      await page.reload()
      await ready()
      await page.waitForTimeout(500)
      expect(asked).toContain('/api/voice')
      expect(asked).not.toContain('/api/voice/messages')
      expect(await chat().count()).toBe(0)
    })

    test('says that the conversation did not come, and tries again', async () => {
      await open('/?portal=money', { stand: () => void (stand.api.isChatFailing = true) })
      await chat().getByText('Не получается загрузить переписку').waitFor()
      const again = chat().getByRole('button', { name: 'Повторить' })
      const gate = Promise.withResolvers<void>()
      stand.api.hold = gate.promise
      await again.focus()
      await page.keyboard.press('Enter')
      await until(() => again.getAttribute('aria-busy'), 'true')
      expect(await focused(again)).toBe(true)
      stand.api.isChatFailing = false
      gate.resolve()
      await chat().getByText('Готово: теперь партию можно скачать одним архивом').waitFor()
      await until(() => focused(chat().getByRole('button', { name: /^Чат с поддержкой: открыть/u })), true)
    })
  })

  describe('the focus when a failure is cured', () => {
    const again = (): Locator => tile('notify').getByRole('button', { name: 'Повторить' })
    const cured = (): Promise<void> => tile('notify').getByText('Telegram подключён').waitFor()
    const isNowhere = (): Promise<boolean> => page.evaluate(() => document.activeElement === document.body)
    const clickOnNothing = async (): Promise<void> => {
      await page.mouse.click(1000, 4)
      expect(await isNowhere()).toBe(true)
    }
    /* A «Повторить» whose promise ends at once: the data come when the test says, as they may after a portal's `retry`. */
    async function openUnanswered(): Promise<void> {
      await open('/?portal=money&broken=notify')
      await page.evaluate(() => {
        const portal: { sections: { id: string; failure?: { text: string; retry: () => unknown } }[] } = Reflect.get(
          globalThis,
          'portal',
        )
        const section = portal.sections.find(({ id }) => id === 'notify')!
        Object.assign(globalThis, { arrive: section.failure!.retry })
        section.failure = { text: 'Нет ответа', retry: () => {} }
      })
      await tile('notify').getByText('Нет ответа').waitFor()
    }
    async function arrive(): Promise<void> {
      await page.evaluate('globalThis.arrive()')
      await cured()
    }

    test('cured by itself for one who only reads, or has clicked an empty place, it takes no focus', async () => {
      await open('/?portal=money&broken=notify&itself')
      await cured()
      expect(await isNowhere()).toBe(true)
      await context.close()
      await open('/?portal=money&broken=notify&itself')
      await clickOnNothing()
      await cured()
      expect(await isNowhere()).toBe(true)
    })

    test('cured by itself under the keyboard on «Повторить», the focus goes to the tile', async () => {
      await open('/?portal=money&broken=notify&itself')
      await again().focus()
      await cured()
      await until(() => focused(opener('notify')), true)
    })

    test('«Повторить» pressed in Safari gives the focus to the tile, however late the data come', async () => {
      await openUnanswered()
      await pressAsSafari(again())
      await page.waitForTimeout(100)
      await arrive()
      await until(() => focused(opener('notify')), true)
    })

    test('a press in Safari is over once the person presses elsewhere', async () => {
      await openUnanswered()
      await pressAsSafari(again())
      await clickOnNothing()
      await arrive()
      expect(await isNowhere()).toBe(true)
    })

    test('another control keeps its focus, though «Повторить» was pressed', async () => {
      await openUnanswered()
      await pressAsSafari(again())
      await opener('devices').focus()
      await arrive()
      expect(await focused(opener('devices'))).toBe(true)
    })

    test('the chat: read anew by itself, it takes no focus', async () => {
      await open('/?portal=money', { stand: () => void (stand.api.isChatFailing = true) })
      await chat().getByText('Не получается загрузить переписку').waitFor()
      stand.api.isChatFailing = false
      /* What vue-query reads anew on: the network is back. */
      await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'))
        window.dispatchEvent(new Event('online'))
      })
      await chat().locator('li').first().waitFor()
      expect(await isNowhere()).toBe(true)
    })

    test('the chat: «Повторить» pressed in Safari gives the focus to its tile', async () => {
      await open('/?portal=money', { stand: () => void (stand.api.isChatFailing = true) })
      await chat().getByText('Не получается загрузить переписку').waitFor()
      stand.api.isChatFailing = false
      await pressAsSafari(chat().getByRole('button', { name: 'Повторить' }))
      await until(() => focused(chat().getByRole('button', { name: /^Чат с поддержкой: открыть/u })), true)
    })
  })

  describe('under a finger', () => {
    /* A headless engine has no on-screen keyboard: the visible part is a fake one, which the package's runtime reads. */
    const FAKE_VIEWPORT = `
      const viewport = Object.assign(new EventTarget(), { width: innerWidth, height: innerHeight, offsetTop: 0, scale: 1 })
      Object.defineProperty(viewport, 'pageTop', { get: () => scrollY })
      Object.defineProperty(globalThis, 'visualViewport', { value: viewport, configurable: true })
    `
    async function keyboardUp(left: number): Promise<void> {
      await page.evaluate((height) => {
        Object.assign(visualViewport!, { width: innerWidth, height })
        visualViewport!.dispatchEvent(new Event('resize'))
      }, left)
      await page.waitForTimeout(600)
    }
    const bottomOf = async (target: Locator): Promise<number> => {
      const box = (await target.boundingBox())!
      return box.y + box.height
    }
    /* The bio of the buyer's card, in its open section, with the cursor in it. */
    async function typeBio(width: number, height: number): Promise<Locator> {
      await open('/?portal=offers&section=buyer', { width, height, isTouch: true, before: FAKE_VIEWPORT })
      await still()
      await dialog().getByRole('button', { name: 'Изменить: О себе' }).click()
      const field = dialog().getByRole('textbox', { name: 'О себе' })
      await until(() => focused(field), true)
      return field
    }

    test('a field of a drawer comes above the keyboard with its buttons', async () => {
      await typeBio(390, 714)
      await keyboardUp(411)
      expect(await bottomOf(dialog().getByRole('button', { name: 'Сохранить' }))).toBeLessThanOrEqual(411)
    })

    test('a tablet turned with a section open keeps the field above the keyboard', async () => {
      const field = await typeBio(1376, 900)
      await keyboardUp(402)
      expect(await bottomOf(field)).toBeLessThanOrEqual(402)
      expect((await dialog().boundingBox())!.y).toBeGreaterThanOrEqual(0)
      expect(await bottomOf(dialog())).toBeLessThanOrEqual(402)
    })

    test('«Отмена» pressed in Safari gives the focus back to the value', async () => {
      await open('/?portal=shipping', { width: 390, isTouch: true })
      const value = head().getByRole('button', { name: /Изменить: Телефон/u })
      await value.click()
      await until(() => focused(head().getByRole('textbox', { name: 'Телефон' })), true)
      await pressAsSafari(head().getByRole('button', { name: 'Отмена' }))
      await until(() => focused(value), true)
    })

    test('saved by a press on the tile in Safari, the focus goes to the tile', async () => {
      await open('/?portal=offers')
      await tile('buyer').getByRole('button', { name: 'Указать телефон' }).click()
      await tile('buyer').getByRole('textbox', { name: 'Телефон' }).fill('+375 29 111-11-11')
      await pressAsSafari(tile('buyer').getByRole('button', { name: 'Сохранить' }))
      await until(() => focused(opener('buyer')), true)
    })

    test('a switch pressed in Safari keeps the focus where it was', async () => {
      await open('/?portal=money')
      await pressAsSafari(tile('notify').getByRole('switch', { name: 'Партия картинок готова' }))
      await until(writes, [['batch', false]])
      await page.waitForTimeout(300)
      expect(await focused(board())).toBe(true)
    })

    test('an address is not broken while its line has room for it', async () => {
      await open('/?portal=shipping', { width: 402, isTouch: true })
      const lines = await head()
        .getByText('daria.petrova@example.com', { exact: true })
        .evaluate((address) => address.getClientRects().length)
      expect(lines).toBe(1)
    })

    test('the box of the account switch has room for its whole outline', async () => {
      await open('/?portal=money&section=plan', { width: 390, isTouch: true })
      await still()
      const room = await dialog()
        .getByText('Это настройки аккаунта')
        .evaluate((words) => {
          const box = words.parentElement!
          let scroller = box.parentElement!
          while (getComputedStyle(scroller).overflowY === 'visible') scroller = scroller.parentElement!
          return box.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        })
      expect(room).toBeGreaterThanOrEqual(1)
    })
  })

  describe('the edges', () => {
    const endsOf = async (): Promise<number[]> => {
      const ends = new Map<number, number>()
      for (const { left, top, height } of await boxes()) ends.set(left, Math.max(ends.get(left) ?? 0, top + height))
      return [...ends.values()]
    }
    /* What a tile says is never cut by the height of its place. */
    const cut = (): Promise<(string | null)[]> =>
      board().evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('[data-profile-content]')]
          .filter((content) => content.offsetHeight > content.parentElement!.clientHeight)
          .map((content) => content.parentElement!.getAttribute('data-profile-tile')),
      )

    test.each(['crew', 'money', 'shipping', 'offers', 'certs', 'report', 'stress'])(
      'the columns of %s end on one line, and every tile fills its place',
      async (portal) => {
        for (const width of [1440, 800]) {
          await open(`/?portal=${portal}`, { width })
          await chat().locator('li').first().waitFor()
          await still()
          const ends = await endsOf()
          expect([width, Math.max(...ends) - Math.min(...ends)]).toEqual([width, 0])
          const drawn = await board().evaluate((root) =>
            [...root.querySelectorAll<HTMLElement>('[data-profile-tile], [data-profile-chat]')].map(
              (one) => one.closest<HTMLElement>('[data-profile-item]')!.offsetHeight - one.offsetHeight,
            ),
          )
          expect(new Set(drawn)).toEqual(new Set([0]))
          expect(await cut()).toEqual([])
          if (width === 1440) await context.close()
        }
      },
    )

    test('a window made narrower and wider again measures the content, not the heights it had given', async () => {
      const [wide, narrow] = [1440, 800]
      const at = async (width: number): Promise<Box[]> => {
        await page.setViewportSize({ width, height: 900 })
        await still()
        return boxes()
      }
      await open('/?portal=shipping', { width: narrow })
      await chat().locator('li').first().waitFor()
      const fresh = await at(narrow)
      await context.close()
      await open('/?portal=shipping', { width: wide })
      await chat().locator('li').first().waitFor()
      const before = await at(wide)
      expect(await at(narrow)).toEqual(fresh)
      expect(await at(wide)).toEqual(before)
    })

    test('a tile higher than its content says more: at no width is it left empty', async () => {
      for (const portal of ['crew', 'shipping', 'certs', 'money']) {
        await open(`/?portal=${portal}&plain`, { width: 1900 })
        await chat().locator('li').first().waitFor()
        for (let width = 1900; width >= 340; width -= 60) {
          await page.setViewportSize({ width, height: 900 })
          await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          )
          const empty = await board().evaluate((root) =>
            [...root.querySelectorAll<HTMLElement>('[data-profile-content]')].map((content) => {
              const place = content.closest<HTMLElement>('[data-profile-item]')!
              const more = place.querySelector<HTMLElement>('[data-profile-more]')
              return place.offsetHeight - content.offsetHeight - (more?.offsetHeight ?? 0)
            }),
          )
          expect([portal, width, empty.filter((px) => px < 0 || px > 64)]).toEqual([portal, width, []])
        }
        await context.close()
      }
      await open('/?portal=crew')
    })

    test.each([360, 390])('at %d px a tile with nothing beside it is as high as what it says', async (width) => {
      const spare: number[] = []
      for (const portal of ['crew', 'shipping', 'certs', 'money']) {
        await open(`/?portal=${portal}`, { width, height: 844, isTouch: true })
        await chat().locator('li').last().waitFor()
        await still()
        spare.push(
          ...(await board().evaluate((root) =>
            [...root.querySelectorAll<HTMLElement>('[data-profile-content]')].flatMap((content) => {
              const place = content.closest<HTMLElement>('[data-profile-item]')!
              return place.offsetWidth > root.clientWidth / 2 ? [place.offsetHeight - content.offsetHeight] : []
            }),
          )),
        )
        if (portal !== 'money') await context.close()
      }
      expect(spare.length).toBeGreaterThan(4)
      expect(new Set(spare)).toEqual(new Set([0]))
    })

    test('a higher chat shows more lines, each of them whole', async () => {
      await open('/?portal=crew')
      await until(() => chat().locator('li').count(), 4)
      await still()
      const [frame, first] = await Promise.all([
        chat().locator('header').boundingBox(),
        chat().locator('li').first().boundingBox(),
      ])
      expect(first!.y).toBeGreaterThanOrEqual(frame!.y + frame!.height)
    })

    test('a tile whose content grows or shrinks takes the line with it', async () => {
      await open('/?portal=crew')
      await chat().locator('li').first().waitFor()
      /* How far the line of all columns is from the end of what this tile says. */
      const isLed = async (): Promise<boolean> => {
        const ends = await endsOf()
        const [own, content] = await Promise.all([
          boxes().then((all) => all.find(({ id }) => id === 'devices')!),
          tile('devices')
            .locator('[data-profile-content]')
            .evaluate((element: HTMLElement) => element.offsetHeight),
        ])
        const line = own.top + content
        /* Tiles stand on the grid of a line of small text. */
        return new Set(ends).size === 1 && ends[0]! >= line && ends[0]! < line + 24
      }
      const before = await endsOf()
      const say = (px: number): Promise<void> =>
        tile('devices')
          .locator('[data-profile-content]')
          .evaluate((content, height) => {
            const more = content.querySelector('[data-more]') ?? content.appendChild(document.createElement('div'))
            more.setAttribute('data-more', '')
            more.setAttribute('style', `flex: none; height: ${height}px`)
          }, px)
      await say(100)
      await until(isLed, true)
      expect(await cut()).toEqual([])
      await say(0)
      await until(endsOf, before)
    })
  })

  describe('the main section of the portal', () => {
    test('stands first, above what asks for attention, and on a phone both stand above the chat', async () => {
      const first = async (count: number): Promise<string[]> => (await boxes()).slice(0, count).map(({ id }) => id)
      await open('/?portal=shipping')
      expect(await first(2)).toEqual(['@person', 'notify'])
      await context.close()
      await open('/?portal=shipping&main=devices')
      expect(await first(2)).toEqual(['@person', 'devices'])
      await context.close()
      await open('/?portal=shipping&main=devices', { width: 390, height: 844, isTouch: true })
      expect(await first(4)).toEqual(['@person', 'devices', 'notify', '@chat'])
    })
  })

  describe('nothing jumps', () => {
    /* Every shift of the page that is not the answer to a press, as the browser counts it. */
    const COUNT_SHIFTS = `
      globalThis.shift = 0
      if (PerformanceObserver.supportedEntryTypes.includes('layout-shift'))
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) globalThis.shift += entry.value
        }).observe({ type: 'layout-shift', buffered: true })
    `
    test.skipIf(engine !== 'chromium').each(['money', 'offers', 'gate', 'stress'])(
      'the first thing seen of %s is the board itself',
      async (portal) => {
        for (const width of [390, 1440]) {
          await open(`/?portal=${portal}`, { width, before: COUNT_SHIFTS })
          await page.waitForTimeout(600)
          expect(await page.evaluate('globalThis.shift')).toBeLessThan(0.001)
          if (width === 390) await context.close()
        }
      },
    )

    test('a section that comes later keeps its column, and the columns are level again', async () => {
      await open('/?portal=money&loading=plan,devices&ms=1500', { before: COUNT_SHIFTS })
      await tile('devices').getByRole('status').waitFor()
      const before = await boxes()
      await until(() => page.getByRole('status').filter({ hasText: 'загружается' }).count(), 0)
      await still()
      const after = await boxes()
      expect(after.map(({ id, left, width }) => [id, left, width])).toEqual(
        before.map(({ id, left, width }) => [id, left, width]),
      )
      for (const id of ['@person', '@chat', 'memory'])
        expect(after.find((box) => box.id === id)?.top).toBe(before.find((box) => box.id === id)!.top)
      expect(overlaps(after)).toEqual([])
      const ends = new Map<number, number>()
      for (const { left, top, height } of after) ends.set(left, Math.max(ends.get(left) ?? 0, top + height))
      expect(new Set(ends.values()).size).toBe(1)
    })

    test('a section asked for anew keeps the height of its tile', async () => {
      await open()
      await chat().locator('li').first().waitFor()
      const before = await boxes()
      const load = (isLoading: boolean): Promise<void> =>
        page.evaluate((now) => {
          const portal: { sections: { id: string; isLoading?: boolean }[] } = Reflect.get(globalThis, 'portal')
          portal.sections.find(({ id }) => id === 'notify')!.isLoading = now
        }, isLoading)
      await load(true)
      await still()
      expect(await boxes()).toEqual(before)
      /* What was there stays: a skeleton stands only where there is nothing to show yet. */
      expect(await tile('notify').getByRole('status').count()).toBe(0)
      expect(await tile('notify').getByText('Telegram подключён').isVisible()).toBe(true)
      await load(false)
      await still()
      expect(await boxes()).toEqual(before)
    })

    test('a section that comes while the board is hidden has its place when it is shown again', async () => {
      await open()
      const show = (isShown: boolean): Promise<void> =>
        board().evaluate((root, shown) => {
          root.style.display = shown ? '' : 'none'
        }, isShown)
      await show(false)
      await still()
      await page.evaluate(() => {
        const portal: { sections: { id: string; title: string }[] } = Reflect.get(globalThis, 'portal')
        const devices = portal.sections.find(({ id }) => id === 'devices')!
        portal.sections = [...portal.sections, { ...devices, id: 'more', title: 'Ещё' }]
      })
      await still()
      await show(true)
      await tile('more').waitFor()
      await still()
      expect(await board().locator('[data-profile-item]:not(.absolute)').count()).toBe(0)
    })

    test('a section that failed says so in its place and comes on «Повторить»', async () => {
      await open('/?portal=money&broken=notify')
      await tile('notify').getByText('Не получилось прочитать настройки').waitFor()
      const before = await boxes()
      await tile('notify').getByRole('button', { name: 'Повторить' }).click()
      await tile('notify').getByText('Telegram подключён').waitFor()
      expect((await boxes()).map(({ id, left }) => [id, left])).toEqual(before.map(({ id, left }) => [id, left]))
    })

    test('«Повторить» stays under the hand while it is tried anew, on the tile and in the opened section', async () => {
      await open('/?portal=money&broken=notify&again=900')
      const again = (place: Locator): Locator => place.getByRole('button', { name: 'Повторить' })
      const words = (place: Locator): Locator => place.getByText('Не получилось прочитать настройки')
      const own = tile('notify')
      await again(own).focus()
      await page.keyboard.press('Enter')
      await until(() => again(own).getAttribute('aria-busy'), 'true')
      expect([await words(own).count(), await own.getByRole('status').count()]).toEqual([1, 0])
      expect(await focused(again(own))).toBe(true)
      /* It has failed once more: the same button, ready again. */
      await until(() => again(own).getAttribute('aria-busy'), null)
      expect(await focused(again(own))).toBe(true)
      await opener('notify').click()
      await again(dialog()).click()
      await until(() => again(dialog()).getAttribute('aria-busy'), 'true')
      expect(await words(dialog()).count()).toBe(1)
      await dialog().getByText('@anna_k').first().waitFor()
      expect(await words(dialog()).count()).toBe(0)
    })

    test('an attempt nobody pressed for takes neither the words nor the focus', async () => {
      await open('/?portal=money&broken=notify&again=900&itself')
      const again = tile('notify').getByRole('button', { name: 'Повторить' })
      await again.focus()
      await until(() => again.getAttribute('aria-busy'), 'true')
      expect(await tile('notify').getByText('Не получилось прочитать настройки').count()).toBe(1)
      await until(() => again.getAttribute('aria-busy'), null)
      expect(await focused(again)).toBe(true)
    })

    test('words given for the opened section alone do not stay on its tile once it is closed', async () => {
      await open('/?portal=money&broken=notify&hushed')
      const words = tile('notify').getByText('Не получилось прочитать настройки')
      expect(await words.count()).toBe(0)
      await opener('notify').click()
      await dialog().getByText('Не получилось прочитать настройки').waitFor()
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      await until(() => words.count(), 0)
      expect(await tile('notify').getByRole('status').count()).toBe(1)
      /* WebKit tells an observer the size of new content before it has applied the container query of the tile (68 px, then 128 in the same
         frame), and calls its own second look an error. */
      if (engine === 'webkit') failures = failures.filter((message) => !message.startsWith('ResizeObserver loop'))
    })

    test('words the tile has said stay through an attempt that its section is closed in', async () => {
      await open('/?portal=money&broken=notify&again=2500')
      await opener('notify').click()
      const again = dialog().getByRole('button', { name: 'Повторить' })
      await again.click()
      await until(() => again.getAttribute('aria-busy'), 'true')
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })
      expect(await tile('notify').getByRole('button', { name: 'Повторить' }).getAttribute('aria-busy')).toBe('true')
    })

    test('the focus of a «Повторить» that has helped goes to its tile', async () => {
      await open('/?portal=money&broken=notify')
      await tile('notify').getByRole('button', { name: 'Повторить' }).focus()
      await page.keyboard.press('Enter')
      await tile('notify').getByText('Telegram подключён').waitFor()
      await until(() => focused(opener('notify')), true)
    })

    test('a change of width keeps what is being typed', async () => {
      await open('/?portal=offers')
      await tile('buyer').getByRole('button', { name: 'Указать телефон' }).click()
      const field = tile('buyer').getByRole('textbox', { name: 'Телефон' })
      await field.fill('+375 29 3')
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await until(async () => new Set((await boxes()).map(({ left }) => left)).size > (width < 640 ? 0 : 1), true)
        expect(await field.inputValue()).toBe('+375 29 3')
      }
    })
  })

  describe('every width', () => {
    /* The head, the chat and the tiles: nothing on anything, nothing past its box, the columns a width has room for. */
    async function inspectAt(width: number, columns: number[]): Promise<void> {
      await page.setViewportSize({ width, height: 900 })
      await until(async () => {
        const all = await boxes()
        const used = new Set(all.map(({ left }) => left)).size
        return columns.includes(used) && all.every(({ left, width: own }) => left + own <= width)
      }, true)
      await still()
      expect([width, overlaps(await boxes())]).toEqual([width, []])
      const wide = await page.evaluate(
        (room) =>
          [...document.querySelectorAll('body *')]
            .filter((element) => element.getBoundingClientRect().right > room + 1)
            .map((element) => `${element.tagName} ${element.textContent?.slice(0, 60)}`),
        width,
      )
      expect([width, wide]).toEqual([width, []])
      expect([width, await page.evaluate(() => document.scrollingElement!.scrollWidth)]).toEqual([width, width])
      const spilled = await board().evaluate((root) =>
        [...root.querySelectorAll('[data-profile-tile], [data-profile-chat], section[aria-label]')]
          .filter((element) => element.scrollWidth > element.clientWidth + 1)
          .map((element) => element.getAttribute('data-profile-tile') ?? element.tagName),
      )
      expect([width, spilled]).toEqual([width, []])
    }

    test('the richest portal with the longest words', async () => {
      await open('/?portal=stress&plain')
      await inspectAt(360, [1, 2])
      await inspectAt(390, [1, 2])
      await inspectAt(760, [2])
      await inspectAt(1024, [3])
      await inspectAt(1440, [3])
      await inspectAt(1920, [3])
      expect(await board().locator('[data-profile-tile]').count()).toBe(13)
    })

    test('the smallest portal stands finished at every width', async () => {
      await open('/?portal=gate&plain')
      await inspectAt(360, [1])
      await inspectAt(390, [1])
      await inspectAt(760, [2])
      await inspectAt(1920, [2])
    })
  })

  describe('a finger', () => {
    /* Each thing to press has 40 px of its own around its middle, or it or its label is that large itself. */
    const small = (): Promise<string[]> =>
      page.evaluate(() => {
        const inside = document.querySelector('[role="dialog"]') ?? document.querySelector('[data-nuxt-stack-profile]')!
        return [
          ...inside.querySelectorAll<HTMLElement>('button, a[href], input, textarea, [role="tab"], [role="switch"]'),
        ]
          .filter((control) => control.checkVisibility() && !control.closest('[inert], [aria-hidden="true"]'))
          .filter((control) => {
            control.scrollIntoView({ block: 'center' })
            const own = (control.closest('label') ?? control).getBoundingClientRect()
            if (own.width >= 40 && own.height >= 40) return false
            const box = control.getBoundingClientRect()
            const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
            return [
              [x - 19, y],
              [x + 19, y],
              [x, y - 19],
              [x, y + 19],
            ].some(([left, top]) => {
              const hit = document.elementFromPoint(left!, top!)
              return !hit || !(control.contains(hit) || hit.closest('label')?.contains(control))
            })
          })
          .map((control) => control.outerHTML.slice(0, 160))
      })

    test.each(['money', 'offers', 'certs', 'shipping', 'stress'])('finds nothing under 40 px in %s', async (portal) => {
      await open(`/?portal=${portal}`, { width: 390, height: 844, isTouch: true })
      await still()
      expect(await small()).toEqual([])
    })

    test('finds nothing under 40 px in an opened drawer', async () => {
      await open('/?portal=money&section=plan', { width: 390, height: 844, isTouch: true })
      await dialog().waitFor()
      await still()
      expect(await small()).toEqual([])
    })
  })

  describe('axe finds nothing', () => {
    test.each(['light', 'dark'] as const)('%s', async (colorScheme) => {
      for (const path of [
        '/?portal=money',
        '/?portal=offers',
        '/?portal=certs&visit',
        '/?portal=money&section=plan',
        '/?portal=shipping&section=notify',
      ]) {
        await open(path, { colorScheme })
        if (path.includes('section')) await dialog().waitFor()
        else if (!path.includes('visit')) await chat().locator('li').first().waitFor()
        expect([path, await violations()]).toEqual([path, []])
        await context.close()
      }
      await open('/?portal=gate', { colorScheme, width: 390, height: 844 })
      expect(await violations()).toEqual([])
    })
  })
})
