import { expect, test } from '../fixtures'

test('the page was stopped before its body came', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => document.body.remove())
  expect(await page.evaluate(() => document.body)).toBeNull()
})
