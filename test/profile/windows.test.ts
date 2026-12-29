import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { engines } from '../errors/helpers/browsers.ts'
import { browsing, type Open, type Opened, PHONE } from './helpers.ts'
import { type RowsStand, startRowsStand } from './rows.stand.ts'

/* The windows of the rows in a production build of a portal: a new address by a code, the password, Telegram. */
setDefaultTimeout(120_000)

let stand: RowsStand

beforeAll(async () => {
  stand = await startRowsStand()
}, 600_000)
afterAll(() => stand.stop())

describe.each(engines)('$name', ({ launch }) => {
  const visit = browsing(launch)
  const open = async (path: string, options?: Open): Promise<Opened> => {
    const at = await visit(`${stand.origin}${path}`, options)
    await at.page.locator('[data-row]').first().waitFor()
    return at
  }
  /* The clock is the test's: it moves on by itself until the test moves it. */
  const clock: Open = { before: (page) => page.clock.install() }
  /* A released write has had its answer: the tab has drawn what came of it. */
  const settled = async (at: Opened): Promise<void> => {
    await at.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }

  describe('a new address for signing in', () => {
    const address = (at: Opened) => at.dialog().getByRole('textbox', { name: 'Новый адрес' })
    const cell = (at: Opened) => at.dialog().getByRole('textbox').first()

    async function start(options?: Open): Promise<Opened> {
      const at = await open('/?only=contacts', options)
      await at.row('email').getByRole('button', { name: 'Изменить: Почта' }).click()
      await address(at).waitFor()
      return at
    }
    async function code(at: Opened): Promise<void> {
      await address(at).fill('anna@liniya.example')
      await address(at).press('Enter')
      await at.dialog().getByRole('heading', { name: 'Код из письма' }).waitFor()
    }
    const paste = (at: Opened, digits: string) =>
      cell(at).evaluate((input, text) => {
        const data = new DataTransfer()
        data.setData('text', text)
        input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      }, digits)

    test('asks for an address it can send to, and says why it cannot', async () => {
      const at = await start()
      await address(at).fill('anna')
      await address(at).press('Enter')
      await at.dialog().getByText('Проверьте адрес: в нём нужны @ и точка').waitFor()
      await address(at).fill('Anna@example.com')
      await address(at).press('Enter')
      await at.dialog().getByText('Это ваш нынешний адрес').waitFor()
      await at.fail('send', 'Этот адрес уже занят')
      await address(at).fill('busy@example.com')
      await address(at).press('Enter')
      await at.dialog().getByText('Этот адрес уже занят').waitFor()
      expect(await address(at).inputValue()).toBe('busy@example.com')
      expect(await at.calls('send')).toEqual([['busy@example.com']])
    })

    test('six digits change it: pasted, the wrong and the stale ones refused in the server’s words', async () => {
      const at = await start()
      await code(at)
      await at.until(() => cell(at).evaluate((input) => input === document.activeElement), true)
      await paste(at, '111111')
      await at.dialog().getByText('Неверный код. Проверьте цифры в письме').waitFor()
      const kept = await at
        .dialog()
        .getByRole('textbox')
        .evaluateAll((cells) => cells.map((one) => (one instanceof HTMLInputElement ? one.value : '')).join(''))
      expect(kept).toBe('111111')
      await paste(at, '000000')
      await at.dialog().getByText('Код устарел. Запросите новый').waitFor()
      /* It stands for some seconds only. */
      const saved = at.row('email').getByRole('status').filter({ hasText: 'Сохранено' }).waitFor({ state: 'attached' })
      await paste(at, '123456')
      await at.dialog().waitFor({ state: 'detached' })
      expect((await at.calls('confirm')).at(-1)).toEqual(['anna@liniya.example', '123456'])
      await at.row('email').getByText('anna@liniya.example').waitFor()
      await saved
      await at.until(() => at.focused(), 'Изменить: Почта')
    })

    test('sends another letter only after a pause, and takes another address', async () => {
      const at = await start(clock)
      await code(at)
      const again = at.dialog().getByRole('button', { name: /Отправить ещё раз/u })
      await at.until(() => again.isDisabled(), true)
      await at
        .dialog()
        .getByRole('button', { name: /через \d+ с/u })
        .waitFor()
      await at.page.clock.runFor(31_000)
      await at.until(() => again.isDisabled(), false)
      await again.click()
      await at.until(async () => (await at.calls('send')).length, 2)
      await at.until(() => again.isDisabled(), true)
      await at.dialog().getByRole('button', { name: 'Другой адрес' }).click()
      await address(at).waitFor()
      expect(await address(at).inputValue()).toBe('anna@liniya.example')
    })

    test('Escape leaves the address as it was and gives the focus back', async () => {
      const at = await start()
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await at.until(() => at.focused(), 'Изменить: Почта')
      expect(await at.calls('send')).toEqual([])
    })

    test('opens by itself when «Указать» asked for it', async () => {
      const at = await visit(`${stand.origin}/?frame`)
      await at.page.getByRole('button', { name: 'Сменить почту' }).click()
      await address(at).waitFor()
    })

    test('a code sent after the window was opened again moves nothing in the new one', async () => {
      const at = await start()
      await at.hold('send')
      await address(at).fill('anna@liniya.example')
      await address(at).press('Enter')
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await at.row('email').getByRole('button', { name: 'Изменить: Почта' }).click()
      await address(at).waitFor()
      await at.release('send')
      await settled(at)
      expect(await at.dialog().getByRole('heading').textContent()).toBe('Новая почта')
      expect(await address(at).inputValue()).toBe('')
    })
  })

  describe('the password', () => {
    const present = (at: Opened) => at.dialog().getByLabel('Пароль сейчас', { exact: true })
    const next = (at: Opened) => at.dialog().getByLabel('Новый пароль', { exact: true })
    const submit = (at: Opened) => at.dialog().getByRole('button', { name: 'Сменить пароль' })

    async function start(): Promise<Opened> {
      const at = await open('/?only=security')
      await at.row('password').getByRole('button', { name: 'Сменить: Пароль' }).click()
      await at.until(() => present(at).evaluate((input) => input === document.activeElement), true)
      return at
    }

    test('takes the present and the next, shown on demand, and says how long the next must be', async () => {
      const at = await start()
      await at.dialog().getByText('Не меньше 8 знаков').waitFor()
      expect(await submit(at).isDisabled()).toBe(true)
      await present(at).fill('old-secret')
      await next(at).fill('short')
      await submit(at).click()
      await at.dialog().getByText('Нужно не меньше 8 знаков').waitFor()
      expect(await at.calls('password')).toEqual([])
      expect(await next(at).getAttribute('type')).toBe('password')
      await at.dialog().getByRole('button', { name: 'Показать новый пароль' }).click()
      expect(await next(at).getAttribute('type')).toBe('text')
      expect(await present(at).getAttribute('type')).toBe('password')
      await next(at).fill('a new long one')
      await submit(at).click()
      await at.dialog().waitFor({ state: 'detached' })
      expect(await at.calls('password')).toEqual([['old-secret', 'a new long one']])
      await at.row('password').getByText('Изменён только что').waitFor()
      await at.until(() => at.focused(), 'Сменить: Пароль')
    })

    test('keeps what was typed when refused, sends a link to who forgot, and starts empty again', async () => {
      const at = await start()
      await at.fail('password', 'Пароль сейчас не подходит')
      await present(at).fill('old-secret')
      await next(at).fill('a new long one')
      await next(at).press('Enter')
      await at.dialog().getByRole('alert').filter({ hasText: 'Пароль сейчас не подходит' }).waitFor()
      expect(await next(at).inputValue()).toBe('a new long one')
      await at.dialog().getByRole('button', { name: 'Забыли? Пришлём ссылку' }).click()
      await at.dialog().getByRole('status').filter({ hasText: 'Отправили ссылку на почту' }).waitFor()
      expect(await at.calls('forgot')).toEqual([[]])
      expect(await at.dialog().locator('input[autocomplete=username]').inputValue()).toBe('anna@example.com')
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await at.row('password').getByRole('button', { name: 'Сменить: Пароль' }).click()
      await present(at).waitFor()
      expect([await present(at).inputValue(), await next(at).inputValue()]).toEqual(['', ''])
      expect(await at.dialog().getByRole('alert').count()).toBe(0)
    })

    test('the link is told in the words of the portal, when it has them', async () => {
      const at = await start()
      await at.page.evaluate(() => {
        const { data }: { data: { link: string } } = Reflect.get(globalThis, 'stand')
        data.link = 'Отправили на anna@example.com, ссылка живёт час'
      })
      await at.dialog().getByRole('button', { name: 'Забыли? Пришлём ссылку' }).click()
      await at.dialog().getByRole('status').filter({ hasText: 'ссылка живёт час' }).waitFor()
    })

    test('opens by itself when «Указать» asked for it', async () => {
      const at = await visit(`${stand.origin}/?frame`)
      await at.page.getByRole('button', { name: 'Придумать пароль' }).click()
      await present(at).waitFor()
    })

    test('a password saved after the window was opened again leaves the new one open', async () => {
      const at = await start()
      await at.hold('password')
      await present(at).fill('old-secret')
      await next(at).fill('a new long one')
      await next(at).press('Enter')
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await at.row('password').getByRole('button', { name: 'Сменить: Пароль' }).click()
      await next(at).fill('typed anew')
      await at.release('password')
      await settled(at)
      /* Longer than the window's closing takes: a late «done» would have taken it away. */
      await at.page.waitForTimeout(500)
      expect(await at.dialog().getAttribute('data-state')).toBe('open')
      expect(await next(at).inputValue()).toBe('typed anew')
    })

    test('a refusal that comes after the window is closed is said in a notice', async () => {
      const at = await start()
      await at.hold('password')
      await at.fail('password', 'Пароль сейчас не подходит')
      await present(at).fill('old-secret')
      await next(at).fill('a new long one')
      await next(at).press('Enter')
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await at.release('password')
      await at.page.locator('li').filter({ hasText: 'Пароль сейчас не подходит' }).waitFor()
    })
  })

  describe('Telegram', () => {
    const code = (at: Opened) => at.dialog().getByRole('img', { name: 'QR-код: открывает бота в телефоне' })
    const link = (at: Opened) => at.dialog().getByRole('link', { name: /Открыть Telegram/u })
    const count = async (at: Opened, name: string) => (await at.calls(name)).length
    const connect = (at: Opened) => at.row('telegram').getByRole('button', { name: 'Подключить' })
    const state = (at: Opened, value: 'on' | 'blocked') =>
      at.page.evaluate((one) => (window.stand.data.telegram = { state: one, account: '@anna_kov' }), value)
    const tab = (at: Opened, seen: 'visible' | 'hidden') =>
      at.page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
        document.dispatchEvent(new Event('visibilitychange'))
      }, seen)

    async function start(options?: Open): Promise<Opened> {
      const at = await open('/?only=notify', options)
      await connect(at).waitFor()
      return at
    }
    async function window_(at: Opened): Promise<void> {
      await connect(at).click()
      await link(at).and(at.page.locator('[href]')).waitFor()
    }

    test('asks for a link when the window opens, and draws it as a code on white', async () => {
      const at = await start()
      expect(await count(at, 'invite')).toBe(0)
      await window_(at)
      expect(await count(at, 'invite')).toBe(1)
      expect(await link(at).getAttribute('href')).toBe('https://t.me/my_app_bot?start=1')
      expect(await link(at).getAttribute('target')).toBe('_blank')
      expect(await code(at).evaluate((svg) => getComputedStyle(svg).backgroundColor)).toMatch(
        /^(?:rgb\(255, 255, 255\)|oklch\(1 0 0\))$/u,
      )
      expect(await code(at).locator('path').getAttribute('d')).toContain('h1v1h-1z')
    })

    test('on a phone is a button alone', async () => {
      const at = await start(PHONE)
      await window_(at)
      expect(await code(at).count()).toBe(0)
      expect((await link(at).innerText()).trim()).toBe('Открыть Telegram')
    })

    test('reads the state while it waits, says by itself that the person is connected, and stops', async () => {
      const at = await start(clock)
      await window_(at)
      expect(await count(at, 'refresh')).toBe(0)
      await at.page.clock.runFor(6500)
      expect(await count(at, 'refresh')).toBeGreaterThanOrEqual(2)
      await at.page.evaluate(() => (window.stand.found = 'on'))
      await at.page.clock.runFor(3500)
      await at.dialog().getByRole('status').filter({ hasText: 'Подключено: @anna_kov' }).waitFor({ state: 'attached' })
      await at.dialog().getByRole('heading', { name: 'Telegram подключён' }).waitFor()
      expect(await at.row('telegram').locator('.bg-primary\\/15').count()).toBe(1)
      const reads = await count(at, 'refresh')
      await at.page.clock.runFor(10_000)
      expect(await count(at, 'refresh')).toBe(reads)
      await at.dialog().getByRole('button', { name: 'Готово' }).click()
      await at.dialog().waitFor({ state: 'detached' })
    })

    test('asks nothing while the tab is hidden, and reads at once when it is back', async () => {
      const at = await start(clock)
      await window_(at)
      await at.page.clock.pauseAt(await at.page.evaluate(() => Date.now() + 100))
      await tab(at, 'hidden')
      await at.page.clock.runFor(10_000)
      expect(await count(at, 'refresh')).toBe(0)
      await tab(at, 'visible')
      expect(await count(at, 'refresh')).toBe(1)
    })

    test('reads at once when the person comes back from the Telegram program', async () => {
      const at = await start(clock)
      await window_(at)
      await at.page.clock.pauseAt(await at.page.evaluate(() => Date.now() + 100))
      await at.page.evaluate(() => window.dispatchEvent(new Event('focus')))
      expect(await count(at, 'refresh')).toBe(1)
    })

    test('reads nothing after the window is closed', async () => {
      const at = await start(clock)
      await window_(at)
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await at.page.clock.runFor(10_000)
      expect(await count(at, 'refresh')).toBe(0)
      await at.until(() => at.focused(), 'Подключить')
    })

    test('a link that ran out stops the reading and offers a new one', async () => {
      const at = await start(clock)
      await at.page.evaluate(() => (window.stand.life = 60_000))
      await window_(at)
      await at.page.clock.runFor(61_000)
      await at.dialog().getByText('Код устарел').waitFor()
      const reads = await count(at, 'refresh')
      await at.page.clock.runFor(10_000)
      expect(await count(at, 'refresh')).toBe(reads)
      expect(await count(at, 'invite')).toBe(1)
      await at.dialog().getByRole('button', { name: 'Показать новый' }).click()
      await code(at).waitFor()
      expect(await count(at, 'invite')).toBe(2)
    })

    test('a link dated in the past, by a wrong clock of the device, is still shown', async () => {
      const at = await start()
      await at.page.evaluate(() => (window.stand.life = -3_600_000))
      await window_(at)
      await code(at).waitFor()
      expect(await at.dialog().getByText('Код устарел').count()).toBe(0)
    })

    test('a link that did not come is said, and asked for again', async () => {
      const at = await start()
      await at.fail('invite', 'Бот пока не настроен')
      await connect(at).click()
      await at.dialog().getByRole('alert').filter({ hasText: 'Бот пока не настроен' }).waitFor()
      await at.fail('invite', undefined)
      await at.dialog().getByRole('button', { name: 'Повторить' }).click()
      await code(at).waitFor()
    })

    test('a link that never comes is given up on, and can be asked for again', async () => {
      const at = await start(clock)
      await at.hold('invite')
      await connect(at).click()
      await at.dialog().waitFor()
      await at.page.clock.runFor(21_000)
      await at.dialog().getByRole('alert').filter({ hasText: 'Telegram не отвечает' }).waitFor()
      await at.page.evaluate(() => (window.stand.controls.invite = {}))
      await at.dialog().getByRole('button', { name: 'Повторить' }).click()
      await code(at).waitFor()
    })

    test('a window closed and opened while the link is on its way still shows it, asked for once', async () => {
      const at = await start()
      await at.hold('invite')
      await connect(at).click()
      await at.dialog().waitFor()
      await at.page.keyboard.press('Escape')
      await at.dialog().waitFor({ state: 'detached' })
      await connect(at).click()
      await at.dialog().waitFor()
      await at.release('invite')
      await code(at).waitFor()
      expect(await count(at, 'invite')).toBe(1)
    })

    test('a window mounted already open, as a tile opens it, asks for the link at once', async () => {
      const at = await visit(`${stand.origin}/first`)
      await at.page.getByRole('button', { name: 'Окно Telegram' }).click()
      await code(at).waitFor()
      expect(await count(at, 'invite')).toBe(1)
    })

    test('a stopped bot: what to do, the chat of the bot, and the state read when the person is back', async () => {
      const at = await start()
      await state(at, 'blocked')
      await at.row('telegram').getByText('Нажмите «Запустить» или «Разблокировать».').waitFor()
      const chat = at.row('telegram').getByRole('link', { name: 'Открыть Telegram' })
      expect(await chat.getAttribute('href')).toBe('https://t.me/my_app_bot')
      expect(await count(at, 'refresh')).toBe(0)
      await at.page.evaluate(() => (window.stand.found = 'on'))
      await at.page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await at.row('telegram').getByRole('button', { name: 'Проверить' }).waitFor()
    })

    test('«Проверить» says what became of the message', async () => {
      const at = await start()
      await state(at, 'on')
      const check = at.row('telegram').getByRole('button', { name: 'Проверить' })
      await check.click()
      await at.row('telegram').getByRole('status').filter({ hasText: 'Отправили вам проверочное сообщение' }).waitFor()
      await at.page.evaluate(() => (window.stand.verdict = { text: 'Бот остановлен', isOk: false }))
      await check.click()
      const verdict = at.row('telegram').getByRole('status').filter({ hasText: 'Бот остановлен' })
      await verdict.waitFor()
      expect(await verdict.getAttribute('class')).toContain('text-warning')
      await at.fail('check', 'Подождите минуту')
      await check.click()
      await at.row('telegram').getByRole('alert').filter({ hasText: 'Подождите минуту' }).waitFor()
    })

    test('«Отключить» asks first and says what it takes away', async () => {
      const at = await start()
      await state(at, 'on')
      await at.row('telegram').getByRole('button', { name: 'Отключить' }).click()
      await at.dialog().getByText('Сообщения будут приходить на почту.').waitFor()
      expect(await count(at, 'disconnect')).toBe(0)
      await at.dialog().getByRole('button', { name: 'Отключить', exact: true }).click()
      await connect(at).waitFor()
      expect(await count(at, 'disconnect')).toBe(1)
    })
  })

  describe('everyone', () => {
    const WINDOWS: [string, string, (at: Opened) => Promise<unknown>][] = [
      [
        'the address',
        '/?only=contacts',
        (at) => at.row('email').getByRole('button', { name: 'Изменить: Почта' }).click(),
      ],
      [
        'the code',
        '/?only=contacts',
        async (at) => {
          await at.row('email').getByRole('button', { name: 'Изменить: Почта' }).click()
          await at.dialog().getByRole('textbox').fill('anna@liniya.example')
          await at.dialog().getByRole('textbox').press('Enter')
          await at.dialog().getByRole('heading', { name: 'Код из письма' }).waitFor()
        },
      ],
      [
        'the password',
        '/?only=security',
        (at) => at.row('password').getByRole('button', { name: 'Сменить: Пароль' }).click(),
      ],
      [
        'the question',
        '/?only=security',
        (at) => at.row('devices').getByRole('button', { name: 'Выйти на других устройствах' }).click(),
      ],
      [
        'Telegram',
        '/?only=notify',
        async (at) => {
          await at.row('telegram').getByRole('button', { name: 'Подключить' }).click()
          await at.dialog().locator('a[href]').waitFor()
        },
      ],
    ]

    test.each(WINDOWS)('axe finds nothing in the window of %s, light and dark', async (_name, path, show) => {
      for (const colorScheme of ['light', 'dark'] as const) {
        const at = await open(path, { colorScheme })
        await show(at)
        await at.dialog().waitFor()
        expect(await at.violations()).toEqual([])
      }
    })

    test.each(WINDOWS)('the window of %s fits 390 px, with targets of 40 px', async (_name, path, show) => {
      const at = await open(path, PHONE)
      await show(at)
      await at.dialog().waitFor()
      expect(await at.sideScroll()).toBeLessThanOrEqual(0)
      expect(await at.dialog().evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
      expect(await at.small('[role=dialog]')).toEqual([])
    })
  })
})
