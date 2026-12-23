import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { type Browser, chromium } from 'playwright-core'

import { codeLetter, type LetterBrand } from '../../src/mail/code-letter.ts'

const brand: LetterBrand = {
  name: 'my-app.example.com',
  url: 'https://my-app.example.com',
  colors: ['#c084fc', '#fb923c'],
}

describe('слова письма', () => {
  test('тема и текст: код, срок и что делать тому, кто его не просил', () => {
    const { subject, text } = codeLetter({ code: '012340', brand })
    expect(subject).toBe('Код для входа в my-app.example.com')
    expect(text).toBe(`Код для входа в my-app.example.com: 012340

Действует 5 минут, подходит один раз. Не подошёл — запросите новый.

Не запрашивали код? Не обращайте внимания на это письмо: без кода войти нельзя.
`)
  })

  test.each([
    [30, '1 минуту'],
    [60, '1 минуту'],
    [120, '2 минуты'],
    [600, '10 минут'],
    [660, '11 минут'],
    [1260, '21 минуту'],
  ])('срок %s с — «%s»', (expiresInSeconds, words) => {
    const { html, text } = codeLetter({ code: '1', brand, expiresInSeconds })
    expect(text).toContain(`Действует ${words},`)
    expect(html).toContain(`Действует ${words} ·`)
  })

  test('другой повод: подпись, тема и совет — свои', () => {
    const { subject, html, text } = codeLetter({
      code: '123456',
      brand,
      title: 'Код для смены адреса',
      subject: 'Новый адрес для входа',
      unasked: 'Напишите нам.',
    })
    expect(subject).toBe('Новый адрес для входа')
    for (const part of ['Код для смены адреса', 'Напишите нам.']) expect(html).toContain(part)
    expect(text).toStartWith('Новый адрес для входа: 123456')
  })

  test('чужое в названии и адресе — текст, а не разметка и не заголовок письма', () => {
    const evil = { ...brand, name: '<img src=x>\r\nBcc: a@b.c', url: 'https://x.example/"onclick="y' }
    const { subject, html } = codeLetter({ code: '<b>1</b>', brand: evil })
    expect(subject).not.toMatch(/[\r\n]/u)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('"onclick')
  })
})

describe('в почте', () => {
  let browser: Browser
  beforeAll(async () => {
    browser = await chromium.launch()
  })
  afterAll(() => browser.close())

  const show = async (html: string, width: number) => {
    const page = await browser.newPage({ viewport: { width, height: 600 } })
    await page.setContent(html)
    return page
  }
  const preview = async (previewCode: boolean) => {
    const page = await show(codeLetter({ code: '482915', brand, previewCode }).html, 600)
    const line = page.locator('body > div')
    const shown = [await line.textContent(), await line.isVisible()]
    await page.close()
    return shown
  }

  test.each([320, 390, 800])('окно %s: письмо в него помещается, код — одной строкой и целиком', async (width) => {
    const page = await show(codeLetter({ code: '482915', brand }).html, width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const code = page.locator('p', { has: page.locator('span') })
    expect(await code.innerText()).toBe('482915')
    expect((await code.boundingBox())!.height).toBeLessThan(60)
    await page.close()
  })

  test('название из широких букв узкому окну не мешает', async () => {
    const page = await show(codeLetter({ code: '482915', brand: { ...brand, name: 'forum.modem.com' } }).html, 320)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    await page.close()
  })

  test('код в уведомлении — только если проект не против; на экране строки предпросмотра нет', async () => {
    expect(await preview(true)).toEqual(['Код для входа: 482915', false])
    expect(await preview(false)).toEqual(['Действует 5 минут', false])
  })
})
