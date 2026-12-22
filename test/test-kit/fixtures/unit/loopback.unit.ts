import { afterAll, expect, test } from 'bun:test'
import { get } from 'node:http'
import net from 'node:net'

const server = Bun.serve({
  port: 0,
  fetch(request, own) {
    if (own.upgrade(request)) return
    return new Response('ok')
  },
  websocket: { message: (socket, message) => void socket.send(message) },
})
const port = server.port ?? 0

afterAll(() => server.stop(true))

test('fetch к себе', async () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    expect(await (await fetch(`http://${host}:${String(port)}/`)).text()).toBe('ok')
  }
  expect(await (await fetch('data:text/plain,ok')).text()).toBe('ok')
})

test('сокеты к себе', async () => {
  await new Promise<void>((resolve, reject) => {
    net.connect(port, '127.0.0.1', () => resolve()).on('error', reject)
  })
  const body = await new Promise<string>((resolve, reject) => {
    get(`http://localhost:${String(port)}/`, (response) => {
      response.setEncoding('utf8')
      response.on('data', resolve)
    }).on('error', reject)
  })
  expect(body).toBe('ok')
  const socket = await Bun.connect({ hostname: 'localhost', port, socket: { data() {} } })
  socket.end()
})

test('WebSocket к себе', async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/`)
  const answer = await new Promise((resolve, reject) => {
    socket.onopen = () => socket.send('эхо')
    socket.onmessage = (event) => resolve(event.data)
    socket.onerror = reject
  })
  socket.close()
  expect(answer).toBe('эхо')
})

test('окружение юнита', () => {
  expect(process.env.BUN_UNIT_TEST).toBe('1')
  expect(process.env.FIXTURE_TOKEN).toBe('dummy')
})
