/* A foreign address named in `allow` or by the test stand's storage is open to both requests and sockets. */
import { ask, expect, foreign, test } from '../fixtures'

test('названный чужой адрес открыт', async ({ page }) => {
  await page.goto('/')
  expect(await ask(page, `http://${foreign}/allowed`)).toBe('чужой ответ')
  expect(await ask(page, `ws://${foreign}/allowed-socket`)).toBe('эхо')
})
