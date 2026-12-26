import { test } from '../fixtures'

/* The end of a sign-in: the test has seen what it wanted, and the page is on its way to the next one. */
for (const method of ['isSkewed', 'route', 'measure']) {
  test(`the page leaves when asked for ${method}`, async ({ page }) => {
    await page.goto('/ok-shell')
    await page.evaluate((name) => {
      Object.defineProperty(globalThis, 'nuxtStackInspect', {
        configurable: true,
        set(api: Record<string, (...values: unknown[]) => unknown>) {
          const leave = (...values: unknown[]) => {
            location.replace('/title-truncated')
            return api[name]!(...values)
          }
          Object.defineProperty(globalThis, 'nuxtStackInspect', { value: { ...api, [name]: leave } })
        },
      })
    }, method)
  })
}
