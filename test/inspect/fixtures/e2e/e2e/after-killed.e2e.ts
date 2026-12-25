/* First, before the stand gets ready for its own records. */
import './leftover'

import { test } from '../fixtures'

test('a clean page after a killed run', async ({ page }) => {
  await page.goto('/ok-shell')
})
