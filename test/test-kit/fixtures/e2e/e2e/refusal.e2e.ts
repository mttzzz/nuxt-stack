/* The browser logs our own server's refusal itself: no failure. The same words from the page,
   a foreign socket and other browser messages do fail. */
import { ask, expect, test } from '../fixtures'

test('отказ своего сервера ресурсу и сокету', async ({ page, baseURL }) => {
  const socket = String(baseURL).replace('http', 'ws')
  await page.goto('/')
  expect(await ask(page, '/missing')).toBe('нет такого')
  /* The session was revoked, the tab reconnects: 401 on upgrade. */
  expect(await ask(page, `${socket}/refused`)).toBe('отказ')
  /* The page left without waiting for the handshake. */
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

/* In WebKit a worker's socket is visible only through the browser's message. */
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
