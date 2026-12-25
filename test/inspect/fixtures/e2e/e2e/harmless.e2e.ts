/* Whatever happens to the page under measurement, a test that has passed stays passed. */
import { type Page } from '@playwright/test'

import { expect, test } from '../fixtures'

test('страница зависла', async ({ page }) => {
  await page.goto('/ok-shell')
  await page.evaluate(() => {
    setTimeout(() => {
      for (;;);
    })
  })
})

test('страница ругается на новую ширину', async ({ page }) => {
  await page.goto('/ok-shell')
  await page.evaluate(() => {
    addEventListener('resize', () => {
      console.error('ширина не та')
      void fetch('https://api.example.com/width')
      throw new Error('ширина не та')
    })
  })
})

test('страница закрыта', async ({ page }) => {
  await page.goto('/ok-shell')
  await page.close()
})

test('на странице не страница', async ({ page }) => {
  await page.goto('/api/orders')
})

test('мигнуло и ушло', async ({ page }) => {
  await page.goto('/ok-shell')
  await page.evaluate(() => {
    const cover = document.createElement('div')
    cover.style.cssText = 'position:absolute;inset:0;background:#fff'
    document.querySelector('main')!.append(cover)
    setTimeout(() => cover.remove(), 150)
  })
})

test('уведомление поверх кнопки', async ({ page }) => {
  await page.goto('/ok-shell')
  await page.evaluate(() => {
    const toasts = document.createElement('ol')
    toasts.dataset.slot = 'viewport'
    toasts.style.cssText = 'position:fixed;inset:0;margin:0;background:#eee'
    toasts.innerHTML = '<li>Сохранено</li>'
    document.body.append(toasts)
  })
})

test.describe('страница на несколько тестов', () => {
  let shared: Page
  test.beforeAll(async ({ browser }) => {
    shared = await browser.newPage()
    await shared.goto(`${String(process.env.STAND_URL)}/ok-shell`)
    await shared.locator('main').evaluate((main) => main.scrollTo(0, 300))
  })
  test.afterAll(() => shared.close())

  test('первый', () => {
    expect(shared.viewportSize()?.width).toBe(1280)
  })

  test('второй', async () => {
    expect(shared.viewportSize()?.width).toBe(1280)
    expect(await shared.locator('main').evaluate((main) => main.scrollTop)).toBe(300)
  })
})
