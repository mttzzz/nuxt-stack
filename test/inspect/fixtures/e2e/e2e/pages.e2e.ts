import { test } from '../fixtures'

test('чистая страница', async ({ page }) => {
  await page.goto('/ok-shell')
})

test('усечённый заголовок', async ({ page }) => {
  await page.goto('/title-truncated')
})

test('кнопка за краем телефона', async ({ page }) => {
  await page.goto('/phone-only')
})

test('в своём контексте', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await page.goto('/glued-words')
  await context.close()
})
