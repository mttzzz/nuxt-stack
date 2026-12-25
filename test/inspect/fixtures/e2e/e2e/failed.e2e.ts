import { expect, test } from '../fixtures'

test('упал сам', async ({ page }) => {
  await page.goto('/title-truncated')
  expect(1).toBe(2)
})

test('в конце сказал ошибку', async ({ page }) => {
  await page.goto('/ok-shell')
  await page.evaluate(() => console.error('последнее слово теста'))
})
