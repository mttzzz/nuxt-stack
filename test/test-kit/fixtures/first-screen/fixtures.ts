import { standTest } from '@mttzzz/nuxt-stack/test/e2e'
import { test as base } from '@playwright/test'

/** Sign-in also opens the page itself: from then on all of the page is in the cache. */
const signIn = async ({ page }, use) => {
  await use(async (client: string) => {
    await page.goto(`/api/dev-login?client=${client}`)
    await page.locator('tbody tr').first().waitFor()
  })
}

export const stand = standTest(base).extend<{ signIn: (client: string) => Promise<void> }>({ signIn })

/* A project without `standTest`, on `test` from `@nuxt/test-utils`: the test stand address comes from
   a fixture, not from the settings, nobody intercepts foreign addresses, and the browser uses the cache. */
export const plain = base.extend<{ host: string; signIn: (client: string) => Promise<void> }>({
  host: ['', { option: true }],
  baseURL: async ({ host }, use) => {
    await use(host)
  },
  signIn,
})
