import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { release } from '../version/helpers/portal.ts'
import { KEY, keptOver, openTab, reload, settled, startPortal } from './helpers/portal.ts'

/* What a reload of the tab brings back, in a production build of a portal that has written nothing for it. */
setDefaultTimeout(120_000)

declare const sign: (who: string) => void
declare const move: (account: string) => void
declare const go: (path: string) => Promise<void>
declare const stateOf: () => Record<string, unknown>
declare const draftOf: () => { script: unknown[]; prompt: string; model: string }
declare const dayOf: () => number | undefined
declare const fill: (lines: number) => void
declare const attach: () => void
declare const tick: () => void
declare const spoilDay: () => void
declare const ticksOf: () => number[]
declare const isDay: () => number | undefined
declare const wizard: { isReturned: boolean; hasGaps: boolean; files: string[]; undo: () => void }

let portal: Awaited<ReturnType<typeof startPortal>>
beforeAll(async () => {
  portal = await startPortal()
}, 300_000)
afterAll(() => portal?.stop())

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let page: Page
  const errors: string[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await page.context().close()
    expect(errors.splice(0)).toEqual([])
  })

  async function open(path: string, options?: Parameters<typeof openTab>[2]): Promise<void> {
    page = await openTab(browser, portal.origin + path, options)
    page.on('pageerror', ({ message }) => errors.push(message))
  }
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  /** What the package says at a form of something not finished, and the press that fills it. */
  const offer = () => page.getByRole('status').filter({ hasText: 'не закончили' })
  const bringBack = () => button('Вернуть').click()
  const word = () =>
    page.getByRole('status').filter({ hasText: /Верну|не закончили|Введите заново|Файлы|изменили, их|уже отправляли/u })
  const option = (name: string) => page.getByRole('option', { name, exact: true }).click()
  const colleague = (changes: object) =>
    page.evaluate((next) => {
      const row = JSON.parse(localStorage.getItem('client') ?? '{}')
      localStorage.setItem('client', JSON.stringify({ ...row, ...next, updatedAt: '2027-01-01T00:00:09.000Z' }))
    }, changes)
  const sent = () => page.evaluate(() => JSON.parse(localStorage.getItem('sent') ?? '[]') as object[])

  describe('the edit form', () => {
    test('what was changed is back, with a word about it; the rest is the record as it is now', async () => {
      await open('/edit')
      expect(await word().count()).toBe(0)
      await field('Имя').fill('Анна Мария')
      await field('Ответственный').click()
      await option('Вера')
      await field('Цена').fill('250')
      await colleague({ note: 'чужая' })
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Анна Мария')
      expect(await field('Ответственный').innerText()).toBe('Вера')
      expect(await field('Цена').inputValue()).toBe('250')
      expect(await field('Заметка').inputValue()).toBe('чужая')
      await word().getByText('Вернули то, что вы вводили.').waitFor()

      await button('Сохранить').click()
      await page.getByText('Сохранено').waitFor()
      expect(await sent()).toEqual([{ name: 'Анна Мария', owner: 3, price: 250 }])
      expect(await word().count()).toBe(0)
      await reload(page)
      expect(await word().count()).toBe(0)
    })

    test('a colleague has changed the same field meanwhile: the dispute the form always shows, nothing written over', async () => {
      await open('/edit')
      await field('Телефон').fill('200')
      await colleague({ phone: '300' })
      await reload(page)
      expect(await field('Телефон').inputValue()).toBe('200')
      await page.getByText('Новый вариант: 300').waitFor()
      await button('Сохранить').click()
      await page.getByText('кто-то изменил те же поля').waitFor()
      expect(await sent()).toEqual([])
    })

    test('he has typed what the record holds by now: there is nothing to tell', async () => {
      await open('/edit')
      await field('Телефон').fill('300')
      await colleague({ phone: '300' })
      await reload(page)
      expect(await word().count()).toBe(0)
      await field('Имя').waitFor()
    })

    test('«Убрать введённое» gives the record back, and the next reload has nothing', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await reload(page)
      await button('Убрать введённое').click()
      expect(await field('Имя').inputValue()).toBe('Анна')
      expect(await word().count()).toBe(0)
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Анна')
    })

    test('«Убрать введённое» leaves what he has typed after that', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await field('Заметка').fill('Старое')
      await reload(page)
      await field('Имя').fill('Новейшая')
      await button('Убрать введённое').click()
      expect(await field('Имя').inputValue()).toBe('Новейшая')
      expect(await field('Заметка').inputValue()).toBe('')
    })

    test('one that saves by itself after a pause does not either, though he has pressed something', async () => {
      await open('/edit?auto=400')
      await page.route('**/api/save', (route) => route.abort())
      await field('Имя').fill('Другая')
      await page.waitForTimeout(700)
      await page.evaluate(() => localStorage.removeItem('sent'))
      await page.unroute('**/api/save')
      await page.reload()
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input')?.value === 'Другая')
      await field('Ответственный').click()
      await option('Анна')
      await page.getByText('Имя', { exact: true }).click()
      await page.waitForTimeout(700)
      expect(await sent()).toEqual([])
    })

    test('reset by the person: nothing is kept', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await button('Сбросить').click()
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Анна')
      expect(await word().count()).toBe(0)
    })

    test('a second reload keeps it as well', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await reload(page)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Другая')
    })

    test('without `UForm` the word stands where all notices do', async () => {
      await open('/edit?bare')
      await field('Имя').fill('Другая')
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Другая')
      await page.locator('ol[data-slot="viewport"] > li').filter({ hasText: 'Вернули то, что вы вводили.' }).waitFor()
    })

    test('a form that saves by itself does not save because it was filled back', async () => {
      await open('/edit?auto')
      await page.route('**/api/save', (route) => route.abort())
      await field('Имя').fill('Другая')
      await page.waitForTimeout(300)
      await page.evaluate(() => localStorage.removeItem('sent'))
      await page.unroute('**/api/save')
      await reload(page)
      await page.waitForTimeout(500)
      expect(await field('Имя').inputValue()).toBe('Другая')
      expect(await sent()).toEqual([])
      await page.getByText('Проверьте и сохраните.').waitFor()
      await button('Сохранить').click()
      await page.getByText('Сохранено').waitFor()
      expect(await sent()).toEqual([{ name: 'Другая' }])
    })
  })

  describe('a plain form', () => {
    test('it offers and touches nothing; after the press every kind of field is back, a list that depends on another one too', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await field('Описание').fill('Две\nстроки')
      await field('Ответственный').click()
      await option('Борис')
      await field('Город').click()
      await option('Минск')
      await field('Улица').click()
      await option('Немига')
      await field('Количество').fill('12')
      await page.getByRole('switch', { name: 'Срочно' }).click()
      await page.getByRole('checkbox', { name: 'Оплачено' }).click()
      await page.getByRole('radio', { name: 'two' }).click()
      await field('Метки').fill('важно')
      await page.keyboard.press('Enter')
      await field('День').fill('2027-02-03')
      await page.locator('[data-testid="editor"] [contenteditable]').fill('Жирный текст')
      await field('Строка 1').fill('первая')
      await button('Добавить строку').click()
      await field('Строка 2').fill('вторая')
      const before = await page.evaluate(() => stateOf())
      expect(before).toMatchObject({ owner: 2, street: 'Немига', count: 12, isUrgent: true, isPaid: true, kind: 'two' })

      await reload(page)
      expect(await page.evaluate(() => stateOf())).toMatchObject({ name: '', kind: 'one', rows: [{ title: '' }] })
      expect(await offer().innerText()).toContain('Вы не закончили: «Заказ»')
      await bringBack()
      await offer().waitFor({ state: 'hidden' })
      expect(await page.evaluate(() => stateOf())).toEqual(before)
      expect(await field('Строка 2').inputValue()).toBe('вторая')
      expect(await field('Улица').innerText()).toBe('Немига')
      expect(await sent()).toEqual([])
    })

    test('a list that depends on another one, in a form that was filled from the start', async () => {
      await open('/plain?filled')
      await field('Город').click()
      await option('Брест')
      await field('Улица').click()
      await option('Ленина')
      await reload(page)
      await bringBack()
      await page.waitForTimeout(100)
      expect(await page.evaluate(() => stateOf())).toMatchObject({ city: 'Брест', street: 'Ленина' })
    })

    test('a list or a tick alone is a change as well', async () => {
      await open('/plain')
      await page.getByRole('checkbox', { name: 'Оплачено' }).click()
      await reload(page)
      await bringBack()
      expect(await page.getByRole('checkbox', { name: 'Оплачено' }).isChecked()).toBe(true)
    })

    test('«Убрать»: it is gone for good, and what stands in the form stays', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await reload(page)
      await field('Описание').fill('Новое')
      await button('Убрать').click()
      expect(await field('Описание').inputValue()).toBe('Новое')
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('')
      expect(await field('Описание').inputValue()).toBe('Новое')
    })

    test('not answered, it waits: a second reload and a new letter do not lose it', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await reload(page)
      await field('Описание').fill('Ещё')
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
      expect(await field('Описание').inputValue()).toBe('Ещё')
    })

    test('a form filled by an answer: he acts before it comes, and nothing is lost', async () => {
      await open('/plain?late')
      await field('Название').fill('Анна Мария')
      await field('Описание').fill('Моё')
      await page.reload()
      await field('Описание').click()
      await settled(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Анна Мария')
      expect(await field('Описание').inputValue()).toBe('Моё')
    })

    test('the session is known late: it is offered all the same', async () => {
      await open('/early')
      await field('Название').fill('Заказ')
      await page.evaluate(() => localStorage.setItem('sessionMs', '900'))
      await page.reload()
      await field('Название').click()
      await offer().waitFor()
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
    })

    test('somebody has changed the field since: his value stays until the person decides', async () => {
      await open('/plain?late&named')
      await field('Название').fill('Анна Мария')
      await field('Описание').fill('Моё')
      await colleague({ name: 'Ольга' })
      await reload(page)
      await offer().waitFor()
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Ольга')
      expect(await field('Описание').inputValue()).toBe('Моё')
      await word().getByText('Часть полей с тех пор изменили, их не трогали.').waitFor()
      await button('Вернуть мои').click()
      expect(await field('Название').inputValue()).toBe('Анна Мария')
      expect(await word().count()).toBe(0)
    })

    test('«Сбросить» after it has come back empties the form for good', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await reload(page)
      await bringBack()
      await button('Сбросить').click()
      await page.waitForTimeout(200)
      expect(await field('Название').inputValue()).toBe('')
      await reload(page)
      expect(await word().count()).toBe(0)
    })

    test('a file is only named', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await field('Файл').setInputFiles({ name: 'смета.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') })
      await reload(page)
      await bringBack()
      await word().getByText('Файлы выберите заново: смета.pdf.').waitFor()
      await button('Понятно').click()
      expect(await word().count()).toBe(0)
      expect(await field('Название').inputValue()).toBe('Заказ')
    })

    test('a number still being typed is kept, and nobody is sent out of its field', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await field('Количество').fill('25')
      await page.evaluate(() => {
        const box = document.activeElement
        box?.addEventListener('blur', () => localStorage.setItem('left', 'yes'))
        addEventListener('pagehide', () => box !== document.activeElement && localStorage.setItem('left', 'yes'))
      })
      await reload(page)
      expect(await page.evaluate(() => localStorage.getItem('left'))).toBeNull()
      await bringBack()
      expect(await field('Количество').inputValue()).toBe('25')
    })

    test('a form nobody submits may save on a change: it is left out', async () => {
      await open('/plain?auto')
      await field('Название').fill('Заказ')
      await page.waitForTimeout(300)
      await page.evaluate(() => localStorage.removeItem('sent'))
      await reload(page)
      await page.waitForTimeout(300)
      expect(await word().count()).toBe(0)
      expect(await sent()).toEqual([])
    })

    test('a state with no fields at the start, and another object in its place later', async () => {
      await open('/tabs')
      await field('Другое').fill('старое')
      await reload(page)
      await bringBack()
      expect(await field('Другое').inputValue()).toBe('старое')
      await button('Заменить').click()
      await field('Другое').fill('новейшее')
      const text = await keptOver(page)
      expect(text).toContain('новейшее')
      expect(text).not.toContain('старое')
    })
  })

  describe('what was sent', () => {
    const stored = () => keptOver(page)
    const pay = async (opener: string, about: string) => {
      await button(opener).click()
      await field('Сумма').fill('500')
      await field('За что').fill(about)
      await button('Оплатить').click()
    }

    test.each(['Пополнить', 'Пополнить иначе'])(
      '%s: paid, the window is closed, and the next one is empty',
      async (opener) => {
        await open('/money')
        await pay(opener, 'быстро')
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        await button(opener).click()
        expect(await field('Сумма').inputValue()).toBe('')
        expect(await word().count()).toBe(0)
        expect(await stored()).not.toContain('500')
      },
    )

    test.each(['Пополнить', 'Пополнить иначе'])(
      '%s: brought back after a reload and paid, or left by Escape: the window does not fill itself again',
      async (opener) => {
        await open('/money')
        await button(opener).click()
        await field('Сумма').fill('500')
        await reload(page)
        await button(opener).click()
        expect(await field('Сумма').inputValue()).toBe('')
        await bringBack()
        expect(await field('Сумма').inputValue()).toBe('500')
        await button('Оплатить').click()
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        await button(opener).click()
        await page.waitForTimeout(300)
        expect(await field('Сумма').inputValue()).toBe('')
        expect(await word().count()).toBe(0)
        await field('Сумма').fill('70')
        await page.keyboard.press('Escape')
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        await button(opener).click()
        await page.waitForTimeout(300)
        expect(await field('Сумма').inputValue()).toBe('')
        expect(await sent()).toHaveLength(1)
      },
    )

    const warning = () => word().getByText('Вы уже отправляли это. Проверьте, не записалось ли.')

    test.each(['Пополнить', 'Пополнить иначе'])(
      '%s: the page leaves before the answer: the word says to look first, after a second reload too; what was sent is back by a press',
      async (opener) => {
        await open('/money')
        await pay(opener, 'долго')
        await page.waitForTimeout(300)
        await reload(page)
        for (let round = 0; round < 2; round += 1) {
          await button(opener).click()
          await warning().waitFor()
          expect(await offer().count()).toBe(0)
          expect(await field('Сумма').inputValue()).toBe('')
          await reload(page)
        }
        await button(opener).click()
        await bringBack()
        expect([await field('Сумма').inputValue(), await field('За что').inputValue()]).toEqual(['500', 'долго'])
        /* He presses «Оплатить» knowing it. */
        expect(await warning().count()).toBe(1)
        expect(await button('Вернуть').count()).toBe(0)
        expect(await sent()).toHaveLength(1)

        /* Closed without a press, it asks again; thrown away, it does not. */
        await page.keyboard.press('Escape')
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        await button(opener).click()
        await warning().waitFor()
        await button('Убрать').click()
        expect(await word().count()).toBe(0)
        await reload(page)
        await button(opener).click()
        await page.waitForTimeout(300)
        expect(await word().count()).toBe(0)
        expect(await sent()).toHaveLength(1)
      },
    )

    test('brought back and sent again, it is done with', async () => {
      await open('/money')
      await pay('Пополнить', 'долго')
      await reload(page)
      await button('Пополнить').click()
      await bringBack()
      await field('За что').fill('быстро')
      await button('Оплатить').click()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await reload(page)
      await button('Пополнить').click()
      await page.waitForTimeout(300)
      expect(await word().count()).toBe(0)
      expect(await sent()).toHaveLength(2)
    })

    test('a plain form and one of `useEditForm` that creates: the same', async () => {
      for (const [path, name, label] of [
        ['/plain', 'Название', 'Сохранить'],
        ['/create', 'Имя', 'Создать'],
      ] as const) {
        if (path === '/plain') await open(path)
        else await page.goto(portal.origin + path)
        await settled(page)
        await field(name).fill('Платёж')
        await button(label).click()
        await page.waitForTimeout(300)
        await reload(page)
        await warning().waitFor()
        expect(await field(name).inputValue()).toBe('')
        await reload(page)
        await warning().waitFor()
        await bringBack()
        expect(await field(name).inputValue()).toBe('Платёж')
        expect(await warning().count()).toBe(1)
      }
    })

    test('a form that is sent and stays is saved; one that was refused is not finished', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await button('Сохранить').click()
      await page.getByText('Сохранено', { exact: true }).waitFor()
      await reload(page)
      expect(await word().count()).toBe(0)

      await field('Название').fill('Ещё один')
      await page.route('**/api/save', (route) => route.fulfill({ status: 422, json: {} }))
      await button('Сохранить').click()
      await page.getByText('Не сохранено').waitFor()
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Ещё один')
    })

    test('the check of the fields has refused it, and something else was written: it is not finished', async () => {
      await open('/money')
      await button('Пополнить').click()
      await field('За что').fill('аренда')
      await button('Оплатить').click()
      await page.getByText('Введите сумму').waitFor()
      await page.evaluate(() => fetch('/api/save', { method: 'POST', body: '{}' }))
      await reload(page)
      await button('Пополнить').click()
      await bringBack()
      expect(await field('За что').inputValue()).toBe('аренда')
    })
  })

  describe('into which record', () => {
    test('one window for every row: what was typed for the first is not offered in the second', async () => {
      await open('/rows')
      await button('Изменить Почта А').click()
      await field('Отправитель').fill('new@example.com')
      await reload(page)
      await button('Изменить Почта Б').click()
      await page.waitForTimeout(1800)
      expect(await field('Отправитель').inputValue()).toBe('b@example.com')
      expect(await word().count()).toBe(0)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await button('Изменить Почта А').click()
      expect(await field('Отправитель').inputValue()).toBe('a@example.com')
      await bringBack()
      expect(await field('Отправитель').inputValue()).toBe('new@example.com')
    })

    test('two forms of one component: the one gets nothing of the other', async () => {
      await open('/rows')
      await button('Новый проект').click()
      await field('Бюджет').fill('900')
      await reload(page)
      await button('Другой вид').click()
      await button('Новый проект').click()
      expect(await field('Бюджет').inputValue()).toBe('')
      expect(await word().count()).toBe(0)
    })

    test('a form that is given another record while it stands: each gets its own', async () => {
      await open('/rows')
      await button('Клиент 2').click()
      await field('О клиенте').fill('про второго')
      await reload(page)
      expect(await field('О клиенте').inputValue()).toBe('')
      expect(await word().count()).toBe(0)
      await button('Клиент 2').click()
      await bringBack()
      expect(await field('Имя клиента').inputValue()).toBe('Второй')
      expect(await field('О клиенте').inputValue()).toBe('про второго')
      await button('Клиент 1').click()
      await page.waitForTimeout(100)
      expect(await field('О клиенте').inputValue()).toBe('')
      expect(await keptOver(page)).not.toContain('про второго')
    })
  })

  describe('windows', () => {
    test('what was typed in the window of one order is offered there, and not in that of another', async () => {
      await open('/windows')
      await button('Комментарий 1').click()
      await page.getByRole('textbox', { name: 'Комментарий' }).fill('Позвонить')
      await page.getByRole('switch', { name: 'Срочно' }).click()
      await reload(page)
      expect(await page.getByRole('dialog').count()).toBe(0)
      await button('Комментарий 2').click()
      expect(await word().count()).toBe(0)
      await page.keyboard.press('Escape')
      await button('Комментарий 1').click()
      await offer().waitFor()
      /* Closed without an answer: it waits on. */
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await button('Комментарий 1').click()
      await bringBack()
      expect(await page.getByRole('textbox', { name: 'Комментарий' }).inputValue()).toBe('Позвонить')
      expect(await page.getByRole('switch', { name: 'Срочно' }).isChecked()).toBe(true)

      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await reload(page)
      await button('Комментарий 1').click()
      expect(await word().count()).toBe(0)
    })

    test('the window over a record opens by itself with what was typed; closed by the person it does not', async () => {
      await open('/windows')
      await button('Изменить клиента').click()
      await field('Имя').fill('Другая')
      await reload(page)
      await page.getByRole('dialog', { name: 'Клиент' }).waitFor()
      expect(await field('Имя').inputValue()).toBe('Другая')
      await word().waitFor()

      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await reload(page)
      expect(await page.getByRole('dialog').count()).toBe(0)
      await button('Изменить клиента').click()
      expect(await field('Имя').inputValue()).toBe('Анна')
    })
  })

  describe('whose it is, and for how long', () => {
    test('«Обновить» of the notice brings it back, and a page that asks «leave?» keeps quiet about what is kept', async () => {
      await open('/edit?ask')
      const asked: string[] = []
      page.on('dialog', (dialog) => {
        asked.push(dialog.type())
        void dialog.accept()
      })
      await field('Имя').fill('Другая')
      await release(page)
      const loaded = page.waitForEvent('load')
      await button('Обновить').click()
      await loaded
      await settled(page)
      expect(asked).toEqual([])
      expect(await field('Имя').inputValue()).toBe('Другая')
      await reload(page)
      expect(asked).toEqual(['beforeunload'])
    })

    test('another person in the same tab gets nothing, and the first one neither after that', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.evaluate(() => localStorage.setItem('who', 'boris'))
      await reload(page)
      expect(await word().count()).toBe(0)
      await page.evaluate(() => localStorage.setItem('who', 'anna'))
      await reload(page)
      expect(await word().count()).toBe(0)
    })

    test('another account of the same person gets nothing of what was typed in the first', async () => {
      await open('/plain')
      await field('Название').fill('Личное')
      await page.evaluate(() => localStorage.setItem('account', 'company'))
      await reload(page)
      expect(await word().count()).toBe(0)

      /* Gone over without a reload: what stands on the screen was typed for the other one. */
      await field('Название').fill('Для компании')
      await page.evaluate(() => move('own'))
      expect(await keptOver(page)).not.toContain('компании')
      expect(await word().count()).toBe(0)
      await field('Название').fill('Снова личное')
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Снова личное')
    })

    test('signing out forgets what waits in another page of the tab', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.reload()
      await page.waitForFunction(() => 'go' in window)
      await page.evaluate(() => go('/'))
      await page.evaluate(() => sign(''))
      await page.evaluate(() => sign('anna'))
      await page.evaluate(() => go('/plain'))
      await settled(page)
      expect(await word().count()).toBe(0)
    })

    test('signed out and then reloaded: the storage is empty', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.evaluate(() => sign(''))
      expect(await keptOver(page)).toBe('')
    })

    test('an «enter as» visit keeps nothing and is given nothing', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.evaluate(() => localStorage.setItem('who', 'by anna'))
      await reload(page)
      expect(await word().count()).toBe(0)
      await field('Название').fill('В гостях')
      expect(await keptOver(page)).toBe('')
      expect(await word().count()).toBe(0)
    })

    test('a guest: nothing is kept', async () => {
      await open('/public', { who: '' })
      await field('Вопрос').fill('Сколько?')
      expect(await keptOver(page)).toBe('')
    })

    test('a day later, or opened anew after another page, it is not there', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.waitForTimeout(150)
      await page.goto(`${portal.origin}/`)
      await page.goto(`${portal.origin}/plain`)
      await settled(page)
      expect(await word().count()).toBe(0)

      await field('Название').fill('Заказ')
      await page.context().addInitScript((key) => {
        const text = sessionStorage.getItem(key)
        if (text)
          sessionStorage.setItem(
            key,
            text.replaceAll(/"at":(?<at>\d+)/gu, (_, at) => `"at":${at - 90_000_000}`),
          )
      }, KEY)
      await reload(page)
      expect(await word().count()).toBe(0)
    })

    test('another tab gets nothing, though it starts with a copy of the storage', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.reload()
      await settled(page)
      await field('Описание').fill('Ещё')
      const opening = page.waitForEvent('popup')
      await page.evaluate(() => void window.open('/plain'))
      const copy = await opening
      await settled(copy)
      await copy.reload()
      await settled(copy)
      expect(await copy.getByText('не закончили').count()).toBe(0)
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
    })

    test('a phone throws the hidden page away: what was typed is back; a page that is looked at leaves nothing behind', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      const look = (state: string) =>
        page.evaluate((next) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next })
          document.dispatchEvent(new Event('visibilitychange'))
        }, state)
      const stored = () => page.evaluate((key) => sessionStorage.getItem(key), KEY)
      expect(await stored()).toBeNull()
      await page.waitForTimeout(150)
      await look('hidden')
      expect(await stored()).toContain('Заказ')
      await look('visible')
      expect(await stored()).toBeNull()
      await page.evaluate(() => Reflect.deleteProperty(document, 'visibilityState'))
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
      expect(await stored()).toBeNull()
    })

    test('a tab the browser has put to sleep by itself: it comes back as if by «Back»', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.context().addInitScript(() => {
        Object.defineProperty(document, 'wasDiscarded', { get: () => true })
        const real = performance.getEntriesByType.bind(performance)
        performance.getEntriesByType = (type) =>
          type === 'navigation' ? [{ type: 'back_forward' } as unknown as PerformanceEntry] : real(type)
      })
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
    })

    test('a storage that is forbidden or full: everything works, nothing is kept', async () => {
      for (const kind of ['forbidden', 'full']) {
        const tab = await openTab(browser, `${portal.origin}/`)
        tab.on('pageerror', ({ message }) => errors.push(message))
        await tab.context().addInitScript((how) => {
          const fail = () => {
            throw new DOMException('no', how === 'full' ? 'QuotaExceededError' : 'SecurityError')
          }
          if (how === 'full') Storage.prototype.setItem = fail
          else Object.defineProperty(window, 'sessionStorage', { get: fail })
        }, kind)
        page = tab
        await page.evaluate(() => localStorage.setItem('client', '{}'))
        await page.goto(`${portal.origin}/plain`)
        await field('Название').fill('Заказ')
        await button('Добавить строку').click()
        /* What fails as the page leaves, nobody hears. */
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await reload(page)
        expect(await word().count()).toBe(0)
        await field('Название').fill('Работает')
        if (kind === 'full') await tab.context().close()
      }
    })
  })

  describe('another build', () => {
    const rewrite = (change: string) =>
      page.context().addInitScript(
        ([key, code]) => {
          const text = sessionStorage.getItem(key)
          if (!text) return
          const bundle = JSON.parse(text)
          // oxlint-disable-next-line typescript/no-implied-eval -- the test says what the other build has written
          for (const entry of bundle.entries) new Function('entry', code)(entry)
          sessionStorage.setItem(key, JSON.stringify(bundle))
        },
        [KEY, change] as const,
      )

    test('a field that is gone or holds something else is dropped, the rest is back, and the word says so', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await field('Описание').fill('Слова')
      await rewrite(`
        entry.value.draft.fields.about = [['a'], ['b', 'c']]
        entry.value.draft.fields.gone = ['', 'x']
      `)
      await reload(page)
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
      expect(await field('Описание').inputValue()).toBe('')
      await word().getByText('Вернулось не всё').waitFor()
    })

    test('a field that holds something else by now is no dispute: it is left out', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await field('Заметка').fill('Слова')
      await rewrite(`entry.value.fields.note = [['a'], ['b', 'c']]`)
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Другая')
      expect(await field('Заметка').inputValue()).toBe('')
      await word().getByText('Вернулось не всё').waitFor()
    })

    test('nonsense in the storage breaks nothing', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await rewrite('entry.value.fields = { name: 5, phone: [{ "~": "calendar", value: 1 }, null], note: null }')
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Анна')
      await page
        .context()
        .addInitScript((key) => sessionStorage.setItem(key, '{"person":"anna","entries":[null]}'), KEY)
      await reload(page)
      expect(await field('Имя').inputValue()).toBe('Анна')
    })
  })

  describe('with a line: `useKept`', () => {
    test('a text, a chosen tab and the card that was open', async () => {
      await open('/kept')
      await field('Ответ').fill('Добрый день')
      await page.getByRole('tab', { name: 'Вторая' }).click()
      await button('Карточка 7').click()
      await reload(page)
      await page.getByRole('dialog', { name: 'Карточка 7' }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      expect(await field('Ответ').inputValue()).toBe('Добрый день')
      expect(await page.getByRole('tab', { name: 'Вторая' }).getAttribute('aria-selected')).toBe('true')

      await button('Отправить').click()
      await reload(page)
      expect(await field('Ответ').inputValue()).toBe('')
      expect(await page.getByRole('dialog').count()).toBe(0)
    })

    test('`forget`: what stands there is saved', async () => {
      await open('/kept')
      await field('Ответ').fill('Записано')
      await button('Запомнить').click()
      await reload(page)
      expect(await field('Ответ').inputValue()).toBe('')
    })

    test('a draft of hundreds of kilobytes, with a date; a file is named', async () => {
      await open('/kept')
      await page.keyboard.press('Shift')
      await page.evaluate(() => {
        fill(2000)
        attach()
      })
      const before = await page.evaluate(() => draftOf())
      expect(JSON.stringify(before).length).toBeGreaterThan(300_000)
      await reload(page)
      const after = await page.evaluate(() => draftOf())
      expect(after.script).toEqual(before.script)
      expect(after.prompt).toBe('Кот на крыше')
      expect(await page.evaluate(() => dayOf())).toBe(1_800_000_000_000)
      await page.getByText('Файлы выберите заново: маска.png.').waitFor()
      await button('Убрать введённое').click()
      expect(await page.getByTestId('prompt').innerText()).toBe('')
      await reload(page)
      expect(await page.evaluate(() => wizard.isReturned)).toBe(false)
    })

    test('a set comes back, a day that is none does not and breaks nothing', async () => {
      await open('/kept')
      await page.keyboard.press('Shift')
      await page.evaluate(() => {
        tick()
        spoilDay()
      })
      await reload(page)
      expect(await page.evaluate(() => ticksOf())).toEqual([4])
      expect(await page.evaluate(() => isDay())).toBeUndefined()
    })

    test('it no longer fits: the project says so, or the kind of a field', async () => {
      await open('/kept')
      await page.keyboard.press('Shift')
      await page.evaluate(() => fill(2))
      await page.context().addInitScript((key) => {
        const text = sessionStorage.getItem(key)
        if (text) sessionStorage.setItem(key, text.replace('"model":"two"', '"model":"gone"'))
      }, KEY)
      await reload(page)
      expect(await page.evaluate(() => draftOf())).toEqual({ model: 'one', prompt: '', script: [] } as never)
    })
  })

  describe('never kept', () => {
    test('a kind per field; the rest of the form is', async () => {
      await open('/secrets')
      const typed: Record<string, string> = {
        Вход: 'parol-1',
        'Из письма': '482913',
        Карта: '4111111111111111',
        'Ключ сервиса': 'klyuch-1',
        'Код из приложения': '990011',
        'API key': 'api-1',
        'Строка подключения': 'sk1abcdefghijklmnopqrstuvwxyz0123456789',
        Подпись: 'podpis-1',
        Доступ: 'dostup-1',
        Оклад: '7654',
      }
      for (const [name, value] of Object.entries(typed)) {
        await field(name).fill(value)
      }
      await page.getByPlaceholder('Токен бота').fill('token-1')
      await field('Разряд').click()
      await option('Второй')
      await field('Обычное').fill('обычное')
      await field('Код товара').fill('A-17')
      await field('Максимум токенов').fill('4096')
      /* A password that is shown is a text field. */
      await button('Показать').click()
      const text = await keptOver(page)
      for (const value of [...Object.values(typed), 'token-1', 'Второй']) expect(text).not.toContain(value)
      await bringBack()
      expect(await field('Обычное').inputValue()).toBe('обычное')
      expect(await field('Код товара').inputValue()).toBe('A-17')
      expect((await field('Максимум токенов').inputValue()).replaceAll(/\D/gu, '')).toBe('4096')
      await word().getByText('Вернулось не всё').waitFor()
    })

    test('a field that has left the page with its tab: what was a secret stays one, for `useKept` too', async () => {
      await open('/tabs')
      await field('Название').fill('Сервис')
      await field('Вход').fill('parol-1')
      await field('Карта').fill('4111111111111111')
      await field('Токен').fill('bot-token-1')
      await field('Оклад').fill('7654')
      await field('Мастер').fill('Имя мастера')
      await field('Ключ мастера').fill('klyuch-1')
      await page.getByRole('tab', { name: 'Прочее' }).click()
      await field('Вход').waitFor({ state: 'detached' })
      const text = await keptOver(page)
      expect(text).toContain('Сервис')
      expect(text).toContain('Имя мастера')
      for (const value of ['parol-1', '4111111111111111', 'bot-token-1', '7654', 'klyuch-1']) {
        expect(text).not.toContain(value)
      }
    })

    test('in the edit form too: by the name in its state, and by `keep`', async () => {
      await open('/edit')
      await field('Имя').fill('Другая')
      await field('Оклад').fill('7654')
      await field('Доступ к сервису').fill('dostup-1')
      const text = await keptOver(page)
      expect(text).toContain('Другая')
      for (const value of ['7654', '5000', 'dostup-1']) expect(text).not.toContain(value)
      expect(await field('Оклад').inputValue()).toBe('5000')
      await word().getByText('Введите заново: Оклад, Доступ к сервису.').waitFor()
    })
  })

  describe('the place in what scrolls', () => {
    const topOf = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((box) => Math.round(box.scrollTop))
    const scrollTo = (selector: string, top: number) =>
      page
        .locator(selector)
        .first()
        .evaluate((box, to) => box.scrollTo({ top: to }), top)
    const TABLE = '[data-slot="root"]:has(> table)'
    const LIST = '[data-testid="list"]'
    const BODY = '[data-slot="body"]:has([data-testid="list"])'

    test('a table in its own box, the body of the panel, a list read in portions', async () => {
      await open('/scroll')
      await scrollTo(TABLE, 1234)
      await scrollTo(BODY, 777)
      for (const top of [900, 2100, 3300]) {
        await scrollTo(LIST, top)
        await page.waitForTimeout(300)
      }
      const list = await topOf(LIST)
      expect(list).toBeGreaterThan(3000)
      await reload(page)
      await page.waitForTimeout(1500)
      expect([await topOf(TABLE), await topOf(BODY), await topOf(LIST)]).toEqual([1234, 777, list])
    })

    test('pages that are gone do not stay in memory with their rows', async () => {
      if (engine !== 'chromium') return
      await open('/')
      const cdp = await page.context().newCDPSession(page)
      const nodes = async () => {
        await cdp.send('HeapProfiler.collectGarbage')
        return (await cdp.send('Memory.getDOMCounters')).nodes
      }
      const visit = async (times: number) => {
        for (let round = 0; round < times; round += 1) {
          await page.evaluate(() => go('/scroll'))
          await page.getByText('Строка 0', { exact: true }).waitFor()
          await scrollTo(TABLE, 500)
          await scrollTo(BODY, 300)
          await page.waitForTimeout(60)
          await page.evaluate(() => go('/'))
          await page.getByText('Начало').waitFor()
        }
      }
      await visit(4)
      const before = await nodes()
      await visit(10)
      expect((await nodes()) - before).toBeLessThan(2000)
    })

    test('he has scrolled before the code came: it does not jump', async () => {
      await open('/scroll')
      await scrollTo(TABLE, 1234)
      await page.waitForTimeout(100)
      const code = Promise.withResolvers<void>()
      /* The one that puts the places back: the page works without it. */
      await page.route('**/_nuxt/*.js', async (route) => {
        const answer = await route.fetch()
        const body = await answer.text()
        if (body.includes('textarea, [role=')) await code.promise
        await route.fulfill({ response: answer, body })
      })
      await page.reload()
      await page.getByText('Строка 0', { exact: true }).waitFor()
      await scrollTo(TABLE, 80)
      code.resolve()
      await page.waitForTimeout(700)
      expect(await topOf(TABLE)).toBe(80)
    })

    test('the person who scrolls himself is left alone', async () => {
      await open('/scroll')
      await scrollTo(TABLE, 1234)
      await page.waitForTimeout(100)
      await page.reload()
      await page.getByText('Списки').first().waitFor()
      await page.keyboard.press('Shift')
      await settled(page)
      await page.waitForTimeout(500)
      expect(await topOf(TABLE)).toBe(0)
    })

    test('`DataTable` returns to its row, deeper than the first portion', async () => {
      await open('/orders')
      const table = '.nuxt-stack-table [data-slot="root"]'
      for (let step = 0; step < 4; step += 1) {
        await page.locator(table).evaluate((box) => box.scrollTo({ top: box.scrollHeight }))
        await page.waitForTimeout(400)
      }
      const rowAtTop = () =>
        page.locator(table).evaluate((box) => {
          const from = box.getBoundingClientRect().top + 60
          return [...box.querySelectorAll('tr[data-index]')].find((row) => row.getBoundingClientRect().bottom > from)
            ?.textContent
        })
      const before = await rowAtTop()
      await reload(page)
      await page.waitForTimeout(1500)
      expect(await rowAtTop()).toBe(before)
      expect(Number(/\d+/u.exec(before!)?.[0])).toBeGreaterThan(50)
    })
  })
})
