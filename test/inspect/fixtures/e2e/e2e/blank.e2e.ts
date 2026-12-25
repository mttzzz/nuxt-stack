import { expect, test } from '../fixtures'

test('the page was never opened', async ({ page }) => {
  expect(page.url()).toBe('about:blank')
})
