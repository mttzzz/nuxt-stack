import { ask, foreign, test } from '../fixtures'

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage()
  await page.goto(`${String(process.env.STAND_URL)}/`)
  await ask(page, `http://${foreign}/after-all`)
  await page.close()
})

test('последний тест воркера', () => {})
