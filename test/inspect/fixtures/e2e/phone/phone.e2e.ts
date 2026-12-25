/* Tests on a computer: what the pages look like on a phone is found, and what resizing would only make up is not. */
import { expect, test } from '../fixtures'

test('a popup that follows its button', async ({ page }) => {
  await page.goto('/desk-popup')
  await page.getByRole('button', { name: 'Подробнее' }).click()
  await expect(page.getByRole('button', { name: 'Отмена' })).toBeVisible()
})

test('a keyboard the test drew, and a foreign request the page makes', async ({ page, expectedErrors }) => {
  /* The test expects it: a copy of the page loaded on a phone must not send it either. */
  expectedErrors.push('чужой запрос')
  await page.addInitScript(() => {
    const fake = Object.assign(new EventTarget(), {
      width: innerWidth,
      height: innerHeight,
      scale: 1,
      offsetTop: 0,
      offsetLeft: 0,
    })
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true })
  })
  await page.goto(`/desk-keyboard?foreign=${encodeURIComponent(String(process.env.FOREIGN_URL))}`)
})

test('the sides of a turned phone the test emulated', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 21, left: 59, right: 59 } })
  await page.goto('/desk-insets')
})

test('a state reached by a click', async ({ page }) => {
  await page.goto('/desk-reveal')
  await page.getByRole('button', { name: 'Показать разбивку' }).click()
})

test('a button under the mouse only', async ({ page }) => {
  await page.goto('/desk-hover')
})

test('a button shown to a finger', async ({ page }) => {
  await page.goto('/desk-hover-touch')
})

test('a popup over answers the test gave', async ({ page }) => {
  await page.route('**/api/verylong*', (route) => route.fulfill({ json: [{ id: 1, name: 'Коротко' }] }))
  await page.goto('/desk-mocked-popup')
  await page.getByRole('button', { name: 'Подробнее' }).click()
  await expect(page.getByRole('button', { name: 'Отмена' })).toBeVisible()
})

test('answers the test gave are kept', async ({ context, page }) => {
  await context.route('**/api/verylong*', (route) => route.fulfill({ json: [{ id: 1, name: 'Ж'.repeat(80) }] }))
  await page.goto('/desk-mocked')
  await expect(page.getByText('ЖЖЖ')).toBeVisible()
})

test('a popup over answers the test gave the whole context', async ({ context, page }) => {
  await context.route('**/api/verylong*', (route) => route.fulfill({ json: [{ id: 1, name: 'Коротко' }] }))
  await page.goto('/desk-mocked-popup')
  await page.getByRole('button', { name: 'Подробнее' }).click()
  await expect(page.getByRole('button', { name: 'Отмена' })).toBeVisible()
})
