/* The project's own Chromium arguments: the test stand's name and something unrelated. */
import { ask, expect, foreign, test } from '../fixtures'

test.use({
  launchOptions: { args: ['--host-resolver-rules=MAP app.example.test 127.0.0.1', '--user-agent=my-app-agent'] },
})

const alias = `http://app.example.test:${new URL(process.env.STAND_URL ?? '').port}`

test('имя, направленное проектом на стенд, — стенд', async ({ page }) => {
  await page.goto(`${alias}/`)
  expect(await ask(page, `${alias}/hello`)).toBe('привет')
  expect(await ask(page, `${alias.replace('http', 'ws')}/socket`)).toBe('эхо')
  expect(await page.evaluate(() => navigator.userAgent)).toBe('my-app-agent')
})

test('запрет при своих аргументах остаётся', async ({ page }) => {
  await page.goto(`${alias}/`)
  await ask(page, `ws://${foreign}/args-socket`)
})
