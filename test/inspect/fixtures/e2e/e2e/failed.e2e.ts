import { expect, test } from '../fixtures'

test('упал сам', async ({ page }) => {
  await page.goto('/title-truncated')
  expect(1).toBe(2)
})

test('в конце сказал ошибку', async ({ page }) => {
  await page.goto('/ok-shell')
  /* Fires when the page is already being measured. */
  await page.evaluate(() => {
    Object.defineProperty(globalThis, 'nuxtStackInspect', {
      configurable: true,
      set(value) {
        console.error('последнее слово теста')
        Object.defineProperty(globalThis, 'nuxtStackInspect', { value })
      },
    })
  })
})
