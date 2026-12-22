/* Чужой адрес, названный в `allow` или хранилищем стенда, открыт и запросам, и сокетам. */
import { ask, expect, foreign, test } from '../fixtures'

test('названный чужой адрес открыт', async ({ page }) => {
  await page.goto('/')
  expect(await ask(page, `http://${foreign}/allowed`)).toBe('чужой ответ')
  expect(await ask(page, `ws://${foreign}/allowed-socket`)).toBe('эхо')
})
