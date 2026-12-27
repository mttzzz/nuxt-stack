import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { engines } from '../errors/helpers/browsers.ts'
import { browsing, type Opened, PHONE } from './helpers.ts'
import { type RowsStand, startRowsStand } from './rows.stand.ts'

/* The rows of an opened section in a production build of a portal: what each kind shows, how it writes and what it does when the write
   waits or fails. */
setDefaultTimeout(120_000)

let stand: RowsStand

beforeAll(async () => {
  stand = await startRowsStand()
}, 600_000)
afterAll(() => stand.stop())

describe.each(engines)('$name', ({ launch }) => {
  const visit = browsing(launch)
  const open = async (path = '/', options?: Parameters<typeof visit>[1]): Promise<Opened> => {
    const at = await visit(`${stand.origin}${path}`, options)
    await at.page.locator('[data-row]').first().waitFor()
    return at
  }

  describe('a value changed in place', () => {
    const field = (at: Opened, id: string) => at.row(id).locator('input, textarea')
    const edit = (at: Opened, id: string, name: string) => at.row(id).getByRole('button', { name, exact: true })

    test('Enter saves, the focus goes back to the pencil and the value is lit', async () => {
      const at = await open('/?only=contacts')
      await at.row('phone').getByText('Без телефона нельзя подать заявку').waitFor()
      await edit(at, 'phone', 'Указать: Телефон').click()
      await at.until(() => at.focused(), '')
      expect(await field(at, 'phone').evaluate((element) => element === document.activeElement)).toBe(true)
      expect(await field(at, 'phone').getAttribute('type')).toBe('tel')
      expect(await at.row('phone').getByRole('button', { name: 'Сохранить' }).isDisabled()).toBe(true)
      await field(at, 'phone').fill('  12 34 56  ')
      await field(at, 'phone').press('Enter')
      await edit(at, 'phone', 'Изменить: Телефон').waitFor()
      expect(await at.calls('phone')).toEqual([['12 34 56']])
      await at.until(() => at.focused(), 'Изменить: Телефон')
      expect(await at.row('phone').getByText('12 34 56').count()).toBe(1)
      expect(await at.row('phone').getByText('Без телефона').count()).toBe(0)
      await at.row('phone').getByRole('status').filter({ hasText: 'Сохранено' }).waitFor({ state: 'attached' })
    })

    test('Escape gives up and writes nothing; the pencil takes the focus back', async () => {
      const at = await open('/?only=contacts')
      await edit(at, 'about', 'Изменить: О себе').click()
      await field(at, 'about').fill('Другое')
      await field(at, 'about').press('Escape')
      await field(at, 'about').waitFor({ state: 'detached' })
      await at.until(() => at.focused(), 'Изменить: О себе')
      expect(await at.calls('about')).toEqual([])
      expect(await at.row('about').getByText('Дизайнер кухонь').count()).toBe(1)
    })

    test('a text of many lines saves by Ctrl+Enter, and may be emptied when `clearable`', async () => {
      const at = await open('/?only=contacts')
      await edit(at, 'about', 'Изменить: О себе').click()
      await field(at, 'about').fill('Одна\nДве')
      await field(at, 'about').press('Enter')
      expect(await at.calls('about')).toEqual([])
      await field(at, 'about').press('Control+Enter')
      await field(at, 'about').waitFor({ state: 'detached' })
      expect(await at.calls('about')).toEqual([['Одна\nДве']])
      await edit(at, 'about', 'Изменить: О себе').click()
      await field(at, 'about').fill('')
      await at.row('about').getByRole('button', { name: 'Сохранить' }).click()
      await field(at, 'about').waitFor({ state: 'detached' })
      expect(await at.calls('about')).toEqual([['Одна\nДве'], ['']])
    })

    test('says that a text is too long instead of cutting it', async () => {
      const at = await open('/?only=contacts')
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('1'.repeat(21))
      await at.row('phone').getByText('Слишком длинно: 21 из 20').waitFor()
      expect(await at.row('phone').getByRole('button', { name: 'Сохранить' }).isDisabled()).toBe(true)
      await field(at, 'phone').press('Enter')
      expect(await at.calls('phone')).toEqual([])
      expect(await field(at, 'phone').inputValue()).toHaveLength(21)
    })

    test('a failure is said beside the field, what was typed stays, and the next press tries again', async () => {
      const at = await open('/?only=contacts')
      await at.fail('phone', 'Такой номер уже занят')
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('12 34')
      await field(at, 'phone').press('Enter')
      await at.row('phone').getByText('Такой номер уже занят').waitFor()
      expect(await field(at, 'phone').inputValue()).toBe('12 34')
      await at.fail('phone', undefined)
      await field(at, 'phone').press('Enter')
      await field(at, 'phone').waitFor({ state: 'detached' })
      expect(await at.calls('phone')).toHaveLength(2)
      expect(await at.row('phone').getByText('Такой номер').count()).toBe(0)
    })

    test('waits without dropping the focus, and a second Enter writes nothing more', async () => {
      const at = await open('/?only=contacts')
      await at.hold('phone')
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('12 34')
      await field(at, 'phone').press('Enter')
      const save = at.row('phone').getByRole('button', { name: 'Сохранить' })
      await at.until(() => save.getAttribute('aria-disabled'), 'true')
      await field(at, 'phone').press('Enter')
      await save.click({ force: true })
      expect(await at.calls('phone')).toHaveLength(1)
      expect(await at.page.evaluate(() => document.activeElement !== document.body)).toBe(true)
      await at.release('phone')
      await field(at, 'phone').waitFor({ state: 'detached' })
    })

    test('a value that changes from outside does not overwrite what is being typed', async () => {
      const at = await open('/?only=contacts')
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('12 34')
      await at.page.evaluate(() => (window.stand.data.phone = '99 99'))
      await at.page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      expect(await field(at, 'phone').inputValue()).toBe('12 34')
      await field(at, 'phone').press('Escape')
      await at.row('phone').getByText('99 99').waitFor()
    })

    test('a field given up while it writes: a late failure is said, and a late success leaves the new field alone', async () => {
      const at = await open('/?only=contacts')
      await at.hold('phone')
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('12 34')
      await field(at, 'phone').press('Enter')
      await field(at, 'phone').press('Escape')
      await at.fail('phone', 'Не дошло')
      await at.release('phone')
      await at.row('phone').getByRole('alert').filter({ hasText: 'Не дошло' }).waitFor()
      await at.fail('phone', undefined)
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('12 34')
      await field(at, 'phone').press('Enter')
      await field(at, 'phone').press('Escape')
      await edit(at, 'phone', 'Указать: Телефон').click()
      await field(at, 'phone').fill('99 99')
      await at.release('phone')
      await at.until(() => at.page.evaluate(() => window.stand.data.phone), '12 34')
      expect(await field(at, 'phone').inputValue()).toBe('99 99')
    })

    test('a locked value says why and has no button; a copied one is put on the clipboard', async () => {
      const at = await open('/?only=contacts', {
        before: (page) =>
          page.addInitScript(() => {
            navigator.clipboard.writeText = async (text: string) => void Reflect.set(window, 'copied', text)
          }),
      })
      await at.row('company').getByText('Назначает администратор').waitFor()
      expect(await at.row('company').getByRole('button').count()).toBe(0)
      await at.row('contract').getByRole('button', { name: 'Скопировать: Номер договора' }).click()
      await at.until(() => at.page.evaluate(() => Reflect.get(window, 'copied')), 'Д-2031')
      await at.row('contract').getByRole('status').filter({ hasText: 'Скопировано' }).waitFor({ state: 'attached' })
    })

    test('the field «Указать» asked for is open and focused when the section comes', async () => {
      const at = await visit(`${stand.origin}/?frame`)
      await at.page.getByRole('button', { name: 'Указать телефон' }).click()
      await field(at, 'phone').waitFor()
      await at.until(() => field(at, 'phone').evaluate((element) => element === document.activeElement), true)
      expect(new URL(at.page.url()).search).toBe('?frame&section=contacts&row=phone')
    })

    test('a link with the address of a row opens nothing for typing', async () => {
      const at = await open('/?frame&section=contacts&row=phone')
      await edit(at, 'phone', 'Указать: Телефон').waitFor()
      expect(await field(at, 'phone').count()).toBe(0)
    })

    test('bare, as in the head: the value itself is the button, and its words stay readable', async () => {
      const at = await visit(`${stand.origin}/first`)
      /* The name starts with what is seen: speech input presses it by those words. */
      const phone = at.row('phone').getByRole('button', { name: /^Не указан.*Указать: Телефон$/u })
      await phone.waitFor()
      await phone.click()
      await field(at, 'phone').fill('12 34')
      await field(at, 'phone').press('Enter')
      await at.until(async () => /^12 34.*Изменить: Телефон$/u.test(await at.focused()), true)
    })

    test('a read-only bare value has the whole width of its place: no letter goes to a second line', async () => {
      const at = await visit(`${stand.origin}/first`)
      const words = at.row('login').getByText('anna@example.com')
      await words.waitFor()
      const lines = await words.evaluate((text) => {
        const range = document.createRange()
        range.selectNodeContents(text)
        /* A place exactly as wide as the words. */
        text.closest('dd')!.style.width = `${Math.ceil(range.getBoundingClientRect().width)}px`
        return range.getClientRects().length
      })
      expect(lines).toBe(1)
    })

    test('a choice of the head is saved from its list', async () => {
      const at = await visit(`${stand.origin}/first`)
      await at.row('lang').getByRole('button', { name: 'Изменить: Язык писем' }).click()
      await at.page.getByRole('menuitemcheckbox', { name: 'English' }).click()
      await at.row('lang').getByText('English').waitFor()
      expect(await at.calls('lang')).toEqual([['en']])
    })
  })

  describe('a switch', () => {
    const toggle = (at: Opened) => at.row('sound').getByRole('switch', { name: 'Звук сообщения' })

    test('moves at once; its words and hint press it too', async () => {
      const at = await open('/?only=notify')
      await at.hold('sound')
      await at.row('sound').getByText('Когда приходит ответ').click()
      await at.until(() => toggle(at).getAttribute('aria-checked'), 'false')
      expect(await toggle(at).getAttribute('aria-busy')).toBe('true')
      await at.release('sound')
      await at.until(() => toggle(at).getAttribute('aria-busy'), null)
      expect(await at.calls('sound')).toEqual([[false]])
    })

    test('goes back with words when the write fails', async () => {
      const at = await open('/?only=notify')
      await at.fail('sound', 'Настройка не сохранилась')
      await toggle(at).click()
      await at.row('sound').getByRole('alert').filter({ hasText: 'Настройка не сохранилась' }).waitFor()
      expect(await toggle(at).getAttribute('aria-checked')).toBe('true')
    })

    test('a press while it writes is kept: one write at a time, and the last wish goes after', async () => {
      const at = await open('/?only=notify')
      await at.hold('sound')
      await toggle(at).click()
      await toggle(at).click()
      await at.until(() => toggle(at).getAttribute('aria-checked'), 'true')
      expect(await at.calls('sound')).toEqual([[false]])
      await at.release('sound')
      await at.until(() => at.calls('sound'), [[false], [true]])
      await at.release('sound')
      await at.until(() => toggle(at).getAttribute('aria-busy'), null)
      expect(await toggle(at).getAttribute('aria-checked')).toBe('true')
    })

    test('pressed twice more while it writes, sends nothing more: the wish is already on its way', async () => {
      const at = await open('/?only=notify')
      await at.hold('sound')
      for (let press = 0; press < 3; press += 1) await toggle(at).click()
      await at.release('sound')
      await at.until(() => toggle(at).getAttribute('aria-busy'), null)
      expect(await at.calls('sound')).toEqual([[false]])
      expect(await toggle(at).getAttribute('aria-checked')).toBe('false')
    })

    test('a locked one says the state and why', async () => {
      const at = await open('/?only=notify')
      await at.row('payments').getByText('Приходят всем бухгалтерам').waitFor()
      expect(await at.row('payments').getByRole('switch').count()).toBe(0)
      expect(await at.row('payments').getByText('Включено').count()).toBe(1)
    })

    test('without the words of its own, as on a tile, keeps its name', async () => {
      const at = await visit(`${stand.origin}/first`)
      await at.row('sound').getByRole('switch', { name: 'Звук сообщения' }).click()
      await at.until(() => at.calls('sound'), [[false]])
    })
  })

  describe('a choice', () => {
    test('with explanations is a list of radios, saved by the press', async () => {
      const at = await open('/?only=notify')
      const radio = (name: string) => at.row('chat').getByRole('radio', { name })
      expect(await at.row('chat').getByRole('radio').count()).toBe(3)
      /* Forced: the label covers the whole line, so the explanation is pressed through it, as a finger would. */
      await at.row('chat').getByText('Каждое сообщение в ваших чатах').click({ force: true })
      await at.until(() => at.calls('chat'), [['all']])
      await at.until(() => radio('Все').getAttribute('aria-checked'), 'true')
    })

    test('goes back with words when the write fails', async () => {
      const at = await open('/?only=notify')
      await at.fail('chat', 'Не получилось')
      await at.row('chat').getByRole('radio', { name: 'Не присылать' }).click()
      await at.row('chat').getByRole('alert').filter({ hasText: 'Не получилось' }).waitFor()
      expect(await at.row('chat').getByRole('radio', { name: 'Только важные' }).getAttribute('aria-checked')).toBe(
        'true',
      )
    })

    test('without explanations is a select', async () => {
      const at = await open('/?only=notify')
      await at.row('lang').getByRole('combobox', { name: 'Язык писем' }).click()
      await at.page.getByRole('option', { name: 'Беларуская' }).click()
      await at.until(() => at.calls('lang'), [['be']])
      await at.until(() => at.row('lang').getByRole('combobox').textContent(), 'Беларуская')
    })
  })

  describe('a link, a button, chips and the portal’s own block', () => {
    test('a link shows its value and its news and leads to the page', async () => {
      const at = await open('/?only=other')
      const link = at.row('sent').getByRole('link')
      expect((await link.innerText()).replaceAll(/\s+/gu, ' ').trim()).toBe('Что мы вам присылали 12 за месяц 2')
      await link.click()
      await at.page.getByRole('heading', { name: 'Страница портала' }).waitFor()
    })

    test('a button writes once, waits, and says why it failed', async () => {
      const at = await open('/?only=other')
      const button = at.row('browser').getByRole('button', { name: 'Подключить этот браузер' })
      await at.hold('browser')
      await button.click()
      await at.until(() => button.getAttribute('aria-disabled'), 'true')
      await button.click({ force: true })
      expect(await at.calls('browser')).toHaveLength(1)
      await at.release('browser')
      await at.row('browser').getByText('Подключён', { exact: true }).waitFor()
      await at.fail('browser', 'Браузер не отвечает')
      await at.page.evaluate(() => (window.stand.controls.browser!.hold = false))
      await button.click()
      await at.row('browser').getByRole('alert').filter({ hasText: 'Браузер не отвечает' }).waitFor()
    })

    test('a button that cannot be taken back asks first, with the focus on «Отмена»', async () => {
      const at = await open('/?only=other')
      const button = at.row('programs').getByRole('button', { name: 'Отключить все' })
      await button.click()
      await at.dialog().getByRole('heading', { name: 'Отключить все программы?' }).waitFor()
      await at.until(() => at.focused(), 'Отмена')
      await at.page.keyboard.press('Enter')
      await at.dialog().waitFor({ state: 'detached' })
      expect(await at.calls('programs')).toEqual([])
      await at.until(() => at.focused(), 'Отключить все')
      await button.click()
      await at.dialog().getByRole('button', { name: 'Отключить', exact: true }).click()
      await at.until(() => at.calls('programs'), [[]])
    })

    test('chips are removed by their crosses, put back after a question, and a row without any is absent', async () => {
      const at = await open('/?only=other')
      expect(await at.row('pinned').count()).toBe(0)
      await at.fail('forget', 'Не убралось')
      await at.row('memory').getByRole('button', { name: 'Убрать: Замеры' }).click()
      await at.row('memory').getByRole('alert').filter({ hasText: 'Не убралось' }).waitFor()
      await at.fail('forget', undefined)
      await at.row('memory').getByRole('button', { name: 'Убрать: Замеры' }).click()
      await at.until(() => at.row('memory').getByRole('listitem').allInnerTexts(), ['Рекламации'])
      await at.row('memory').getByRole('button', { name: 'Вернуть как было: Скрыто в календаре' }).click()
      expect(await at.calls('reset')).toEqual([])
      await at.dialog().getByRole('button', { name: 'Вернуть', exact: true }).click()
      await at.row('memory').waitFor({ state: 'detached' })
      expect(await at.calls('reset')).toEqual([[]])
    })

    test('the portal’s own block stands in its row', async () => {
      const at = await open('/?only=other')
      await at.row('card').getByRole('button', { name: 'Кнопка портала' }).click()
      await at.until(() => at.calls('own'), [[]])
    })
  })

  describe('a list', () => {
    const lines = (at: Opened, id: string) =>
      at
        .row(id)
        .getByRole('listitem')
        .allInnerTexts()
        .then((texts) => texts.map((text) => text.replaceAll(/\s+/gu, ' ').trim()))

    test('the one the person is at stands first with no button, twenty equal devices are one line', async () => {
      const at = await open('/?only=security')
      const shown = await lines(at, 'devices')
      expect(shown).toHaveLength(4)
      expect(shown[0]).toBe('Edge на Windows Сейчас это устройство')
      expect(shown[2]).toStartWith('Chrome на Windows · 20 входов')
      expect(shown[3]).toContain('Вход администратора')
      expect(await at.row('devices').getByRole('listitem').first().getByRole('button').count()).toBe(0)
      await at.row('devices').getByText('4 устройства').waitFor()
    })

    test('ending a line ends all its sign-ins, one after another', async () => {
      const at = await open('/?only=security')
      await at
        .row('devices')
        .getByRole('button', { name: /Chrome на Windows · 20 входов/u })
        .click()
      await at.until(async () => (await at.calls('end')).length, 20)
      await at.until(async () => (await lines(at, 'devices')).length, 3)
      expect((await at.calls('end'))[0]).toEqual(['w0'])
    })

    test('an item waits and fails by itself; the others stay pressable', async () => {
      const at = await open('/?only=security')
      await at.hold('end')
      const phone = at.row('devices').getByRole('button', { name: /Safari на iPhone/u })
      await phone.click()
      await at.until(() => phone.getAttribute('aria-disabled'), 'true')
      expect(
        await at
          .row('devices')
          .getByRole('button', { name: /Chrome на Windows · 20/u })
          .getAttribute('aria-disabled'),
      ).toBeNull()
      await at.fail('end', 'Этот вход уже кончился')
      await at.release('end')
      const line = at.row('devices').getByRole('listitem').filter({ hasText: 'Safari на iPhone' })
      await line.getByRole('alert').filter({ hasText: 'Этот вход уже кончился' }).waitFor()
    })

    test('ending all the others asks first', async () => {
      const at = await open('/?only=security')
      await at.row('devices').getByRole('button', { name: 'Выйти на других устройствах' }).click()
      await at.dialog().getByText('Там придётся войти заново.').waitFor()
      expect(await at.calls('others')).toEqual([])
      await at.dialog().getByRole('button', { name: 'Выйти', exact: true }).click()
      await at.until(async () => (await lines(at, 'devices')).length, 1)
      expect(await at.row('devices').getByRole('button').count()).toBe(0)
    })

    test('asks before ending an item when told to, adds one more, and says when there is none', async () => {
      const at = await open('/?only=other')
      await at.row('apps').getByRole('button', { name: 'Подключить Claude' }).click()
      await at.until(() => at.calls('add'), [[]])
      for (const name of ['Claude', 'Курсор']) {
        await at
          .row('apps')
          .getByRole('button', { name: new RegExp(`Отключить: ${name}`, 'u') })
          .click()
        await at
          .dialog()
          .getByRole('heading', { name: `Отключить ${name}?` })
          .waitFor()
        await at.dialog().getByRole('button', { name: 'Отключить', exact: true }).click()
        await at.dialog().waitFor({ state: 'detached' })
      }
      await at.row('apps').getByText('Ничего не подключено').waitFor()
      expect(await at.calls('unplug')).toEqual([['Claude'], ['Курсор']])
    })
  })

  describe('the opened section', () => {
    test('the row of the address comes into sight and is lit for a moment', async () => {
      const at = await open('/?row=memory', { viewport: { width: 1280, height: 500 } })
      await at.until(
        () =>
          at.row('memory').evaluate((element) => {
            const { top, bottom } = element.getBoundingClientRect()
            return top >= 0 && bottom <= innerHeight
          }),
        true,
      )
      const isLit = () => at.row('memory').evaluate((element) => element.className.includes('bg-primary/8'))
      expect(await isLit()).toBe(true)
      await at.until(isLit, false)
    })

    test('keeps the place while its data are on the way, and says when they did not come', async () => {
      const waiting = await visit(`${stand.origin}/?loading`)
      await waiting.page.getByRole('status').filter({ hasText: 'Загрузка' }).waitFor({ state: 'attached' })
      const broken = await visit(`${stand.origin}/?broken`)
      await broken.page.getByRole('alert').filter({ hasText: 'Не удалось загрузить подписку' }).waitFor()
      await broken.page.getByRole('button', { name: 'Повторить' }).click()
      await broken.until(() => broken.calls('retry'), [[]])
    })

    test('in a visit nothing can be pressed but links, and everything can be read', async () => {
      const at = await open('/?visit')
      await at.row('devices').getByText('Chrome на Windows · 20 входов').waitFor()
      expect(
        await at.page
          .locator(
            'main :is(button:enabled, input:enabled, textarea:enabled, [role=switch], [role=radio], [role=combobox])',
          )
          .count(),
      ).toBe(0)
      expect(await at.page.getByRole('link', { name: /Что мы вам присылали|Ссылка портала/u }).count()).toBe(2)
      for (const words of ['Не указан', 'Только важные', 'Русский', 'Рекламации', 'Игорь Орлов, ваш дизайнер']) {
        expect(await at.page.getByText(words).count()).toBeGreaterThan(0)
      }
    })
  })

  describe('everyone', () => {
    test.each(['light', 'dark'] as const)('axe finds nothing, %s', async (colorScheme) => {
      const at = await open('/', { colorScheme })
      await at.row('phone').waitFor()
      expect(await at.violations()).toEqual([])
      await at.row('phone').getByRole('button', { name: 'Указать: Телефон' }).click()
      await at.row('phone').locator('input').fill('1'.repeat(30))
      await at.fail('sound', 'Не получилось')
      await at.row('sound').getByRole('switch').click()
      await at.row('sound').getByRole('alert').waitFor()
      expect(await at.violations()).toEqual([])
      const visiting = await open('/?visit', { colorScheme })
      expect(await visiting.violations()).toEqual([])
      const head = await visit(`${stand.origin}/first`, { colorScheme })
      await head.row('phone').waitFor()
      expect(await head.violations()).toEqual([])
    })

    test('at 390 px nothing scrolls sideways and every target is 40 px', async () => {
      const at = await open('/', PHONE)
      await at.row('devices').getByRole('listitem').first().waitFor()
      expect(await at.sideScroll()).toBeLessThanOrEqual(0)
      expect(await at.small('main')).toEqual([])
      await at.row('about').getByRole('button', { name: 'Изменить: О себе' }).click()
      await at.row('about').locator('textarea').waitFor()
      expect(await at.sideScroll()).toBeLessThanOrEqual(0)
      expect(await at.small('[data-row=about]')).toEqual([])
      const head = await visit(`${stand.origin}/first`, PHONE)
      await head.row('phone').waitFor()
      expect(await head.small('main')).toEqual([])
    })

    test('the windows are not in what a page loads at first', async () => {
      const scripts: Promise<string>[] = []
      const at = await open('/', {
        before: async (page) => {
          page.on('response', (response) => {
            if (response.request().resourceType() === 'script') scripts.push(response.text().catch(() => ''))
          })
        },
      })
      await at.row('password').waitFor()
      await at.page.waitForLoadState('networkidle')
      const loaded = await Promise.all(scripts)
      for (const words of ['Отправили шесть цифр', 'Пароль сейчас', 'Открыть Telegram на этом компьютере']) {
        expect(loaded.some((text) => text.includes(words))).toBe(false)
      }
      expect(loaded.length).toBeGreaterThan(0)
    })
  })
})
