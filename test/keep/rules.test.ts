import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { KEY, keptOver, openTab, reload, settled, startPortal } from './helpers/portal.ts'

/* Whose a draft is, whether it was sent, and whether the person sees the question: what four portals and two reviews have found. */
setDefaultTimeout(120_000)

declare const go: (path: string) => Promise<void>
declare const move: (account: string) => void
declare const stateOf: () => Record<string, unknown>
declare const shellOf: () => string[]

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
  const word = () => page.locator('[data-kept-word] p')
  const offer = () => word().filter({ hasText: 'не закончили' })
  const warning = () => word().filter({ hasText: 'Вы уже отправляли это. Проверьте, не записалось ли.' })
  const notice = () => page.locator('ol[data-slot="viewport"] > li')
  const bringBack = () => button('Вернуть').click()
  const sent = () => page.evaluate(() => JSON.parse(localStorage.getItem('sent') ?? '[]') as object[])
  const walk = async (path: string) => {
    await page.evaluate((to) => go(to), path)
    await settled(page)
  }
  const closed = () => page.getByRole('dialog').waitFor({ state: 'detached' })
  /** Half a minute goes by in half a second: what stands for a time of its own is gone. */
  const hurry = () =>
    page.context().addInitScript(() => {
      const wait = globalThis.setTimeout.bind(globalThis)
      Object.assign(globalThis, {
        setTimeout: (run: () => void, ms = 0) => wait(run, ms >= 20_000 ? 500 : ms),
      })
    })
  const nothing = async () => {
    await page.waitForTimeout(300)
    expect(await word().count()).toBe(0)
  }

  describe('the question is seen', () => {
    /** Wholly inside what the person sees. */
    const isInSight = () =>
      word()
        .first()
        .evaluate((line) => {
          const { top, bottom, left } = line.getBoundingClientRect()
          const seen = document.elementFromPoint(left + 5, (top + bottom) / 2)
          return top >= 0 && bottom <= innerHeight && line.contains(seen)
        })

    test.each([
      ['/deep', 1366, 768],
      ['/deep', 390, 844],
      ['/deep?page', 1366, 768],
      ['/deep?page', 390, 844],
      ['/deep?window', 1366, 768],
      ['/deep?window', 390, 844],
    ])('%s at %dx%d: typed at the bottom, the form begins at its top with the line', async (path, width, height) => {
      await open(path, { viewport: { width, height } })
      await field('Поле 20').fill('внизу')
      await button('Отправить').scrollIntoViewIfNeeded()
      await reload(page)
      await offer().waitFor()
      await page.waitForTimeout(700)
      expect(await isInSight()).toBe(true)

      /* The same of what was sent. */
      await bringBack()
      await field('Заголовок').fill('Платёж')
      await button('Отправить').click()
      await page.waitForTimeout(200)
      await reload(page)
      await warning().waitFor()
      await page.waitForTimeout(700)
      expect(await isInSight()).toBe(true)
    })

    test('a form that has filled itself keeps its place, and its word stands where all notices do', async () => {
      await open('/deep?edit')
      await field('Заметка').fill('внизу')
      await page.locator('[data-slot="body"]').evaluate((box) => box.scrollTo({ top: box.scrollHeight }))
      const top = async () => (await field('Заметка').boundingBox())!.y
      const before = await top()
      await reload(page)
      await notice().filter({ hasText: 'Вернули то, что вы вводили.' }).waitFor()
      /* But for the line that has come above it. */
      expect(Math.abs((await top()) - before)).toBeLessThan(40)
      await notice().getByRole('button', { name: 'Убрать введённое' }).click()
      expect(await field('Заметка').inputValue()).toBe('')
    })

    test('after «Вернуть» the keys are in the form', async () => {
      await open('/deep')
      await field('Заголовок').fill('Заказ')
      await reload(page)
      await bringBack()
      await offer().waitFor({ state: 'detached' })
      expect(await page.evaluate(() => document.activeElement?.closest('form') !== null)).toBe(true)
    })

    test('without a form on the page the question is a notice that stands until it is answered, and says what it is about', async () => {
      await open('/create?bare')
      await field('Имя').fill('Ольга')
      await hurry()
      await reload(page)
      await notice().filter({ hasText: 'Вы не закончили: «Ольга»' }).waitFor()
      await page.waitForTimeout(1000)
      await notice().getByRole('button', { name: 'Вернуть' }).click()
      expect(await field('Имя').inputValue()).toBe('Ольга')
      await notice().waitFor({ state: 'detached' })
    })

    test('of what was sent the notice says it, and the warning stays after «Вернуть»', async () => {
      await open('/create?bare')
      await field('Имя').fill('Платёж')
      await button('Создать').click()
      await page.waitForTimeout(200)
      await reload(page)
      const asked = notice().filter({ hasText: 'Вы уже отправляли: «Платёж»' }).filter({ hasText: 'Проверьте' })
      await asked.waitFor()
      await asked.getByRole('button', { name: 'Вернуть' }).click()
      await asked.waitFor({ state: 'detached' })
      await notice().filter({ hasText: 'Вы уже отправляли это. Проверьте, не записалось ли.' }).waitFor()
      expect(await field('Имя').inputValue()).toBe('Платёж')
    })

    test('a window that is closed: one quiet notice by its title, gone once it is opened; nothing on another page', async () => {
      await open('/windows')
      await button('Комментарий 1').click()
      await page.getByRole('textbox', { name: 'Комментарий' }).fill('Позвонить')
      await reload(page)
      const left = notice().filter({ hasText: 'Вы не закончили: «Комментарий»' })
      await left.filter({ hasText: 'Откройте снова, и введённое можно будет вернуть.' }).waitFor()
      expect(await notice().count()).toBe(1)
      await button('Комментарий 1').click()
      await offer().waitFor()
      await left.waitFor({ state: 'detached' })

      await reload(page)
      await walk('/')
      await page.waitForTimeout(3500)
      expect(await notice().count()).toBe(0)
    })
  })

  describe('whose it is', () => {
    test.each(['/x', '/steady'])(
      '%s/1 -> %s/2: the offer stays with its record, and is there when he comes back',
      async (base) => {
        await open(`${base}/1`)
        await field('Заголовок').fill('первый')
        await reload(page)
        await offer().waitFor()
        await walk(`${base}/2`)
        await nothing()
        await walk(`${base}/1`)
        await bringBack()
        expect(await field('Заголовок').inputValue()).toBe('первый')
      },
    )

    test('the record stands in the query', async () => {
      await open('/steady/1?id=7')
      await field('Заголовок').fill('седьмой')
      await reload(page)
      await offer().waitFor()
      await walk('/steady/1?id=8')
      await nothing()
      await walk('/steady/1?id=7')
      await offer().waitFor()
    })

    test('what was sent waits for him while he looks at the list', async () => {
      await open('/x/1')
      await field('Заголовок').fill('Платёж')
      await button('Отправить').click()
      await page.waitForTimeout(200)
      await reload(page)
      await warning().waitFor()
      await walk('/')
      await walk('/x/1')
      await warning().waitFor()
      await walk('/')
      await reload(page)
      await walk('/x/1')
      await bringBack()
      expect(await field('Заголовок').inputValue()).toBe('Платёж')
    })

    test('the `name` of the form moves to another row', async () => {
      await open('/ways')
      await field('О строке').fill('про первую')
      await reload(page)
      await offer().waitFor()
      await button('Строка b').click()
      await nothing()
      await button('Строка a').click()
      await bringBack()
      expect(await field('О строке').inputValue()).toBe('про первую')
    })

    test('no id anywhere: another record under the same form is not offered what was typed over the first', async () => {
      await open('/plain?late')
      await field('Описание').fill('про Анну')
      await page.evaluate(() => localStorage.setItem('client', JSON.stringify({ name: 'Ольга' })))
      await reload(page)
      await nothing()
    })

    test('two drafts do not run into one: the newer alone', async () => {
      await open('/x/1')
      await field('Заголовок').fill('первый клиент')
      await field('Примечание').fill('адрес первого')
      await reload(page)
      await offer().waitFor()
      await field('Заголовок').fill('второй клиент')
      await reload(page)
      expect(await offer().innerText()).toContain('второй клиент')
      await bringBack()
      expect(await field('Заголовок').inputValue()).toBe('второй клиент')
      expect(await field('Примечание').inputValue()).toBe('')
    })

    test('pressed over another draft, they change places', async () => {
      await open('/x/1')
      await field('Заголовок').fill('первый клиент')
      await field('Примечание').fill('адрес первого')
      await reload(page)
      await field('Заголовок').fill('второй клиент')
      await bringBack()
      expect([await field('Заголовок').inputValue(), await field('Примечание').inputValue()]).toEqual([
        'первый клиент',
        'адрес первого',
      ])
      expect(await offer().innerText()).toContain('второй клиент')
      await bringBack()
      expect([await field('Заголовок').inputValue(), await field('Примечание').inputValue()]).toEqual([
        'второй клиент',
        '',
      ])
    })

    test('a state that outlives its window: typed before it was closed, it counts after that too', async () => {
      await open('/ways')
      await button('Новый проект').click()
      await field('Название проекта').fill('Сайт')
      await page.keyboard.press('Escape')
      await closed()
      await button('Новый проект').click()
      expect(await field('Название проекта').inputValue()).toBe('Сайт')
      await reload(page)
      await button('Новый проект').click()
      await bringBack()
      expect(await field('Название проекта').inputValue()).toBe('Сайт')
    })

    test('«Вернуть» before a slow record has come: it is there after that', async () => {
      await open('/plain?late=1500&named')
      await page.waitForTimeout(1500)
      await field('Описание').fill('Моё')
      await page.waitForTimeout(150)
      await page.reload()
      await bringBack()
      expect(await field('Название').inputValue()).toBe('')
      await page.waitForTimeout(1900)
      expect(await field('Название').inputValue()).toBe('Анна')
      expect(await field('Описание').inputValue()).toBe('Моё')
    })

    test('he types before the record has come: only his field is his', async () => {
      await open('/plain?late=1500&named')
      await page.reload()
      await field('Описание').fill('Моё')
      await page.waitForTimeout(1800)
      expect(await field('Название').inputValue()).toBe('Анна')
      await field('День').fill('2027-02-03')
      const kept = JSON.parse(await keptOver(page)) as { entries: { value: { draft: { fields: object } } }[] }
      expect(Object.keys(kept.entries[0]!.value.draft.fields)).toEqual(['day'])
    })
  })

  describe('whether it was sent', () => {
    const fillPay = async () => {
      await field('Сумма').fill('500')
      await field('За что').fill('аренда')
    }

    test('its own button reads for two seconds before it writes', async () => {
      await open('/ways')
      await fillPay()
      await button('Заплатить').click()
      await page.waitForTimeout(1000)
      await reload(page)
      await warning().waitFor()
      await button('Убрать').click()

      await fillPay()
      await button('Заплатить').click()
      await page.getByText('Готово').waitFor()
      await reload(page)
      await nothing()
    })

    test('he types again after the press: it is not on its way any more', async () => {
      await open('/ways')
      await fillPay()
      await button('Заплатить').click()
      await field('За что').pressSequentially(' за май')
      await reload(page)
      await offer().waitFor()
      expect(await warning().count()).toBe(0)
    })

    test('a write from a button elsewhere does not touch it, answered or not', async () => {
      await open('/ways')
      await fillPay()
      await reload(page)
      await offer().waitFor()
      await field('Что искать').fill('что-то')
      await button('Найти').click()
      await page.getByText('Найдено').waitFor()
      await page.waitForTimeout(200)
      await page.route('**/api/save', (route) => route.fulfill({ status: 502, json: {} }))
      await button('Строка b').click()
      await button('Посторонняя запись').click()
      await page.getByText('Не вышло').waitFor()
      await reload(page)
      await offer().waitFor()
      expect(await warning().count()).toBe(0)
      await bringBack()
      expect(await field('Сумма').inputValue()).toBe('500')
    })

    test('a search that was made is not unfinished', async () => {
      await open('/ways')
      await field('Что искать').fill('Анна')
      await button('Найти').click()
      await page.getByText('Найдено').waitFor()
      await reload(page)
      await nothing()
    })

    test.each([502, 524, 500])('%d says nothing about what was written', async (status) => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.route('**/api/save', (route) => route.fulfill({ status, json: {} }))
      await button('Сохранить').click()
      await page.getByText('Не сохранено').waitFor()
      await reload(page)
      await warning().waitFor()
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
    })

    test('the network was away at the press: nothing has left, it is not finished', async () => {
      await open('/plain')
      await field('Название').fill('Заказ')
      await page.context().setOffline(true)
      await button('Сохранить').click()
      await page.getByText('Не сохранено').waitFor()
      await page.context().setOffline(false)
      await reload(page)
      await offer().waitFor()
      await bringBack()
      expect(await field('Название').inputValue()).toBe('Заказ')
    })

    test('hidden before the write has started, answered, and thrown away by the phone', async () => {
      await open('/ways')
      await fillPay()
      await button('Заплатить').click()
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      const stored = () => page.evaluate((key) => sessionStorage.getItem(key) ?? '', KEY)
      expect(await stored()).toContain('"sent":{')
      await page.getByText('Готово').waitFor()
      await page.waitForTimeout(100)
      expect(await stored()).not.toContain('500')
    })

    test('the payment has changed what the window starts from: the warning is there all the same', async () => {
      await open('/ways')
      await button('Продлить').click()
      await field('Сумма продления').fill('70')
      await button('Оплатить продление').click()
      await page.waitForTimeout(200)
      await reload(page)
      await button('Продлить').click()
      await page.getByText('1 февраля').waitFor()
      await warning().waitFor()
      await button('Понятно').click()
      await nothing()
    })

    test('the window is closed while the answer is on its way, and opened again: the answer comes to it', async () => {
      await open('/money')
      await button('Пополнить').click()
      await field('Сумма').fill('500')
      await field('За что').fill('долго')
      await button('Оплатить').click()
      await page.keyboard.press('Escape')
      await closed()
      await button('Пополнить').click()
      await warning().waitFor()
      await warning().waitFor({ state: 'detached' })
      await closed()
      await button('Пополнить').click()
      await nothing()
      expect(await sent()).toHaveLength(1)
    })

    test('one saved, the next one begins anew', async () => {
      await open('/create')
      await field('Имя').fill('Первая')
      await button('Создать').click()
      await page.waitForTimeout(600)
      await field('Имя').fill('Вторая')
      await reload(page)
      await bringBack()
      expect(await field('Имя').inputValue()).toBe('Вторая')
      expect(await sent()).toHaveLength(1)
    })

    test('a save that was refused because nobody had asked for it is not refused again', async () => {
      await open('/edit?bare')
      await field('Имя').fill('Другая')
      await reload(page)
      const save = () => page.evaluate(() => (Reflect.get(globalThis, 'saveIt') as () => Promise<string>)())
      expect(await save()).toContain('Проверьте и сохраните')
      await page.waitForTimeout(1800)
      expect(await save()).toBe('Сохранено')
      expect(await sent()).toEqual([{ name: 'Другая' }])
    })
  })

  describe('what stands in the fields', () => {
    test('a record chosen by the press that opens the window over it', async () => {
      await open('/ways')
      await button('Изменить 1').click()
      await field('Имя клиента').fill('Другая')
      await reload(page)
      await button('Изменить 1').click()
      expect(await field('Имя клиента').inputValue()).toBe('Другая')
      await word().filter({ hasText: 'Вернули то, что вы вводили.' }).waitFor()
    })

    test('all that was typed is marked: he is told by its label', async () => {
      await open('/ways')
      await button('Изменить 1').click()
      await field('Оклад').fill('7654')
      await reload(page)
      await button('Изменить 1').click()
      await word().filter({ hasText: 'Введите заново: Оклад.' }).waitFor()
      expect(await field('Оклад').inputValue()).toBe('5000')
    })

    test('a secret that is only shown does not take the form along, and stays out', async () => {
      await open('/ways')
      await button('Новый проект').click()
      await field('Название проекта').fill('Сайт')
      await field('Секрет вебхука').fill('abc-1')
      const text = await keptOver(page)
      expect(text).toContain('Сайт')
      for (const secret of ['abc-1', 'a1b2c3d4e5']) expect(text).not.toContain(secret)
      await button('Новый проект').click()
      await bringBack()
      await word().filter({ hasText: 'Введите заново: Секрет вебхука.' }).waitFor()
      expect(await field('Название проекта').inputValue()).toBe('Сайт')
    })

    test('the first act is a hotkey, a paste or one letter in an editor', async () => {
      const editor = () => page.locator('[data-testid="editor"] [contenteditable]')
      await open('/plain')
      await editor().click()
      await page.keyboard.press('a')
      await reload(page)
      await bringBack()
      expect(await page.evaluate(() => stateOf().text)).toBe('<p>a</p>')
      expect(await word().count()).toBe(0)
      await button('Сбросить').click()
      await editor().fill('слово')
      await editor().press('ControlOrMeta+a')
      await editor().press('ControlOrMeta+b')
      await reload(page)
      await bringBack()
      expect(await page.evaluate(() => stateOf().text)).toBe('<p><strong>слово</strong></p>')
    })

    test('a tab chosen by the mouse, by a finger or by the arrows is a change', async () => {
      for (const way of ['mouse', 'finger', 'arrows']) {
        await open('/ways', { hasTouch: way === 'finger' })
        const tab = (name: string) => page.getByRole('tab', { name })
        if (way === 'mouse') await tab('Прежний').click()
        if (way === 'finger') await tab('Прежний').tap()
        if (way === 'arrows') {
          await tab('Новый').focus()
          await page.keyboard.press('ArrowRight')
        }
        await reload(page)
        await bringBack()
        expect(await tab('Прежний').getAttribute('aria-selected')).toBe('true')
        if (way !== 'arrows') await page.context().close()
      }
    })

    test('the offer does not show the id of what was chosen in a list', async () => {
      await open('/plain')
      await field('Ответственный').click()
      await page.getByRole('option', { name: 'Вера', exact: true }).click()
      await reload(page)
      expect(await offer().innerText()).toContain('Вы не закончили здесь.')
    })

    test('a number in a row of a list, with the caret in it', async () => {
      await open('/rows-of-numbers')
      await field('Сумма 2').fill('250')
      await reload(page)
      await bringBack()
      expect(await field('Сумма 2').inputValue()).toBe('250')
    })

    test('a secret of a form stays one when the address changes under it', async () => {
      await open('/steps/1')
      await field('Название').fill('Сервис')
      await field('Вход').fill('parol-1')
      await walk('/steps/2')
      await field('Вход').waitFor({ state: 'detached' })
      await field('Описание').fill('Слова')
      const text = await keptOver(page)
      expect(text).toContain('Слова')
      expect(text).not.toContain('parol-1')
    })
  })

  describe('what is teleported out of the form', () => {
    const editor = () => page.locator('[data-testid="editor"] [contenteditable]')

    test('a title in its window and a text in the editor: the article comes back whole', async () => {
      await open('/article')
      await button('Настройки статьи').click()
      await field('Заголовок').fill('Заголовок до текста')
      await button('Готово').click()
      await closed()
      await editor().click()
      await page.keyboard.type('Первый абзац')
      const before = await page.evaluate(() => stateOf())
      expect(before).toMatchObject({ title: 'Заголовок до текста', text: '<p>Первый абзац</p>' })
      await reload(page)
      expect(await offer().innerText()).toContain('«Первый абзац»')
      await bringBack()
      expect(await page.evaluate(() => stateOf())).toEqual(before)
      expect(await word().count()).toBe(0)
      expect(await editor().innerText()).toBe('Первый абзац')
    })

    test('a field that is edited only in its window', async () => {
      await open('/article')
      await field('Промпт').click()
      await field('Весь промпт').fill('Новое')
      await page.keyboard.press('Escape')
      await closed()
      await reload(page)
      await bringBack()
      expect(await field('Промпт').inputValue()).toBe('Новое')
    })

    test('the line says what the person saw: the name of what was chosen, never its value', async () => {
      await open('/article')
      await field('Цвет').click()
      await page.getByRole('option', { name: 'Синий' }).click()
      await reload(page)
      expect(await offer().innerText()).toContain('Вы не закончили: «Синий»')
      await button('Убрать').click()
      await page.getByRole('radio', { name: 'Всем' }).click()
      await reload(page)
      expect(await offer().innerText()).toContain('Вы не закончили: «Всем»')
      /* Under the edge of the box as its fields are. */
      const inset = await word().evaluate((line) => {
        const text = line.firstElementChild!.getBoundingClientRect()
        const form = line.closest('form')!.getBoundingClientRect()
        return [Math.round(text.left - form.left), Math.round(text.top - form.top)]
      })
      expect(inset).toEqual([24, 8])
    })

    test('a key in the middle of a description: the field is left out and named', async () => {
      await open('/article')
      await button('Настройки статьи').click()
      await field('Заголовок').fill('Сервис')
      await button('Готово').click()
      await closed()
      await field('О чём').fill('Ключ sk1abcdefghijklmnopqrstuvwxyz0123456789 не терять')
      expect(await keptOver(page)).not.toContain('sk1abc')
      await bringBack()
      await word().filter({ hasText: 'Введите заново: О чём.' }).waitFor()
      expect(await page.evaluate(() => stateOf().title)).toBe('Сервис')
    })
  })

  test('the account is switched right after the typing, and the page reloaded at once', async () => {
    await open('/plain')
    await field('Название').fill('Личное')
    await page.waitForTimeout(150)
    await page.evaluate(() => move('company'))
    await page.waitForTimeout(50)
    await page.reload()
    await settled(page)
    await nothing()
  })

  describe('`useKept`', () => {
    const create = () => button('Создать заказ').click()

    test('`sending`: lost on its way, it is not taken for unfinished; refused, it is; answered, it is done with', async () => {
      await open('/lines')
      await field('Что заказать').fill('Платёж')
      await create()
      await page.waitForTimeout(200)
      await reload(page)
      await warning().waitFor()
      expect(await field('Что заказать').inputValue()).toBe('')
      await bringBack()
      expect(await field('Что заказать').inputValue()).toBe('Платёж')
      expect(await warning().count()).toBe(1)
      expect(await sent()).toHaveLength(1)

      await button('Создать заказ').click()
      await page.getByText('Создано').waitFor()
      await page.route('**/api/save', (route) => route.fulfill({ status: 422, json: {} }))
      await field('Что заказать').fill('Стол')
      await create()
      await page.getByText('Не создано').waitFor()
      await page.unroute('**/api/save')
      await reload(page)
      await word().filter({ hasText: 'Вернули то, что вы вводили.' }).waitFor()
      expect(await field('Что заказать').inputValue()).toBe('Стол')

      await create()
      await page.getByText('Создано').waitFor()
      await reload(page)
      await nothing()
      expect(await field('Что заказать').inputValue()).toBe('')
    })

    test('a key that moves: each order has its own draft', async () => {
      await open('/lines')
      await field('Ответ по заказу').fill('первому')
      await button('Другой заказ').click()
      await page.waitForTimeout(100)
      expect(await field('Ответ по заказу').inputValue()).toBe('')
      await field('Ответ по заказу').fill('второму')
      await reload(page)
      expect(await field('Ответ по заказу').inputValue()).toBe('первому')
      await button('Другой заказ').click()
      await page.waitForTimeout(100)
      expect(await field('Ответ по заказу').inputValue()).toBe('второму')
    })

    test('two of one name, one of them empty: the other is kept', async () => {
      await open('/lines')
      await field('Дважды').fill('слова')
      await reload(page)
      expect(await page.evaluate(() => shellOf())).toContain('слова')
    })

    test('an empty word takes no room, and a box that scrolls only sideways keeps its place', async () => {
      await open('/lines')
      const gap = await page.getByTestId('column').evaluate((column) => {
        const [text, , input] = [...column.children]
        return Math.round(input!.getBoundingClientRect().top - text!.getBoundingClientRect().bottom)
      })
      expect(gap).toBe(24)
      const wide = page.getByTestId('wide')
      await wide.evaluate((box) => box.scrollTo({ left: 51 }))
      await reload(page)
      await page.waitForTimeout(500)
      expect(await wide.evaluate((box) => box.scrollLeft)).toBe(51)
    })
  })

  test('reloaded while the network is away, and again once it is back', async () => {
    await open('/plain')
    await field('Название').fill('Заказ')
    await page.waitForTimeout(150)
    await page.context().setOffline(true)
    await page.reload().catch(() => {})
    await page.waitForTimeout(300)
    /* The page of the browser has no storage for the scripts of this test. */
    errors.length = 0
    await page.context().setOffline(false)
    await page.reload()
    await settled(page)
    await bringBack()
    expect(await field('Название').inputValue()).toBe('Заказ')

    /* By a typed address it is another visit. */
    await page.waitForTimeout(150)
    await page.goto(`${portal.origin}/`)
    await page.goto(`${portal.origin}/plain`)
    await settled(page)
    await nothing()
    if (engine === 'chromium') expect(await page.evaluate((key) => sessionStorage.getItem(key), KEY)).toBeNull()
  })
})
