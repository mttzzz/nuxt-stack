/* Everything here is legitimate: the tests must pass. */
import { ask, expect, foreign, test } from '../fixtures'

test('свои запросы, свой сокет и ответ 404', async ({ page, baseURL }) => {
  await page.goto('/')
  expect(await ask(page, '/hello')).toBe('привет')
  expect(await ask(page, `${String(baseURL).replace('http', 'ws')}/socket`)).toBe('эхо')
  expect(await ask(page, '/missing')).toBe('нет такого')
})

test('чужой запрос, подменённый самим тестом', async ({ page }) => {
  await page.route('https://api.example.com/**', (route) =>
    route.fulfill({ body: 'подмена', headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.goto('/')
  expect(await ask(page, 'https://api.example.com/rates')).toBe('подмена')
})

test('сокеты, подменённые routeWebSocket', async ({ page, baseURL }) => {
  await page.routeWebSocket('wss://realtime.example.com/**', (socket) => socket.onMessage(() => socket.send('подмена')))
  await page.routeWebSocket(/\/socket$/u, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => socket.send(`через тест: ${String(message)}`))
  })
  await page.goto('/')
  expect(await ask(page, 'wss://realtime.example.com/live')).toBe('подмена')
  expect(await ask(page, `${String(baseURL).replace('http', 'ws')}/socket`)).toBe('через тест: эхо')
})

test('то, что тест вызывает сам и называет', async ({ page, expectedErrors }) => {
  expectedErrors.push('сбой, который проверяем', /чужой запрос: GET/u)
  await page.goto('/')
  await page.evaluate(() => console.error('сбой, который проверяем'))
  expect(await ask(page, `http://${foreign}/named`)).toBe('отказ')
})
