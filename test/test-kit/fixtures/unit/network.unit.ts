/* Every outbound attempt is swallowed, as notification sending does: on its own such a test would pass. */
import { test } from 'bun:test'
import { request } from 'node:http'
import net from 'node:net'
import { connect } from 'node:tls'

const caught = (error: unknown): void => console.log(`caught: ${String(error)}`)

test('fetch наружу', async () => {
  await fetch('https://api.example.com/v1?q=1', { method: 'POST' }).catch(caught)
})

test('TCP наружу', async () => {
  await new Promise<void>((resolve) => {
    net.connect(6379, '10.255.255.1').on('error', (error) => resolve(caught(error)))
  })
})

test('TLS наружу', async () => {
  await new Promise<void>((resolve) => {
    connect({ host: 'smtp.example.com', port: 465 }).on('error', (error) => resolve(caught(error)))
  })
})

test('node:http наружу', async () => {
  await new Promise<void>((resolve) => {
    request('http://hooks.example.com/notify')
      .on('error', (error) => resolve(caught(error)))
      .end()
  })
})

test('WebSocket наружу', () => {
  try {
    void new WebSocket('wss://live.example.com/socket')
  } catch (error) {
    caught(error)
  }
})

test('Bun.connect наружу', async () => {
  await Bun.connect({ hostname: '192.0.2.1', port: 25, socket: { data() {} } }).catch(caught)
})

test('после отказов следующий тест чист', () => {})
