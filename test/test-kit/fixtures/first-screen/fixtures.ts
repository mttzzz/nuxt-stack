import { standTest } from '@mttzzz/nuxt-stack/test/e2e'
import { test as base } from '@playwright/test'

/** Вход открывает и саму страницу: дальше всё её лежит в кеше. */
const signIn = async ({ page }, use) => {
  await use(async (client: string) => {
    await page.goto(`/api/dev-login?client=${client}`)
    await page.locator('tbody tr').first().waitFor()
  })
}

export const stand = standTest(base).extend<{ signIn: (client: string) => Promise<void> }>({ signIn })

/* Проект без `standTest`, на `test` из `@nuxt/test-utils`: адрес стенда даёт фикстура, а не настройки, чужие адреса никто не перехватывает, и
   браузер пользуется кешем. */
export const plain = base.extend<{ host: string; signIn: (client: string) => Promise<void> }>({
  host: ['', { option: true }],
  baseURL: async ({ host }, use) => {
    await use(host)
  },
  signIn,
})
