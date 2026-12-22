/* Здесь каждый тест сам по себе проходит: уронить его может только фикстура. */
import { chromium } from '@playwright/test'

import { ask, expect, foreign, test } from '../fixtures'

test('чужой запрос', async ({ page }) => {
  await page.goto('/')
  await ask(page, `http://${foreign}/fetch`)
})

test('чужой сокет', async ({ page }) => {
  await page.goto('/')
  await ask(page, `ws://${foreign}/websocket`)
})

test('переход на чужой адрес', async ({ page }) => {
  await page.goto(`http://${foreign}/navigation`).catch(() => {})
})

test('непойманная ошибка', async ({ page }) => {
  await page.goto('/')
  const thrown = page.waitForEvent('pageerror')
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error('взрыв на странице')
    }),
  )
  await thrown
})

test('console.error', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => console.error('ошибка в консоли'))
})

test('называет свою ошибку', async ({ page, expectedErrors }) => {
  expectedErrors.push('ожидаемая только первым')
  await page.goto('/')
  await page.evaluate(() => console.error('ожидаемая только первым'))
})

test('список ожидаемого не переживает тест', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => console.error('ожидаемая только первым'))
})

test('в своём newContext', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await page.goto('/')
  await ask(page, `http://${foreign}/context`)
  await context.close()
})

test('в browser.newPage', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL })
  await page.goto('/')
  await ask(page, `http://${foreign}/new-page`)
  await page.close()
})

test('в браузере, который тест запустил сам', async ({ baseURL }) => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ baseURL })
  await page.goto('/')
  await ask(page, `http://${foreign}/launched`)
  await ask(page, `ws://${foreign}/launched-socket`)
  await browser.close()
})

test.describe('контекст из beforeAll', () => {
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage()
    await page.goto(`${String(process.env.STAND_URL)}/`)
    await ask(page, `http://${foreign}/before-all`)
    await page.close()
  })

  test('первый тест после beforeAll', () => {
    expect(true).toBe(true)
  })
})
