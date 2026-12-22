/* Об отказе своего сервера браузер пишет в консоль сам — это не роняет. Те же слова от страницы, чужой сокет и прочее от браузера — роняют. */
import { ask, expect, test } from '../fixtures'

test('отказ своего сервера ресурсу и сокету', async ({ page, baseURL }) => {
  const socket = String(baseURL).replace('http', 'ws')
  await page.goto('/')
  expect(await ask(page, '/missing')).toBe('нет такого')
  /* Сессию отозвали, вкладка переподключается: 401 на upgrade. */
  expect(await ask(page, `${socket}/refused`)).toBe('отказ')
  /* Страница ушла, не дождавшись рукопожатия. */
  await page.evaluate((url) => new WebSocket(url).close(), `${socket}/socket`)
})

test('слова браузера о ресурсе от самой страницы', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => console.error('Failed to load resource: выдумка страницы'))
})

test('слова браузера о сокете от самой страницы', async ({ page, baseURL }) => {
  await page.goto('/')
  await page.evaluate(
    (url) => console.error(`WebSocket connection to '${url}' failed: выдумка страницы`),
    `${String(baseURL).replace('http', 'ws')}/refused`,
  )
})

/* В WebKit сокет воркера виден только по сообщению браузера. */
test('чужой сокет из воркера', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const worker = new Worker('/worker.js')
        worker.onmessage = resolve
        worker.postMessage('wss://nowhere.invalid/from-worker')
      }),
  )
})

test('сообщение браузера не об отказе сервера', async ({ page }) => {
  await page.goto('/csp')
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const image = new Image()
        image.onerror = resolve
        image.src = '/blocked.png'
      }),
  )
})
