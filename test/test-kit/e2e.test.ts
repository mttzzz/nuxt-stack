import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { networkInterfaces } from 'node:os'

import { engines } from '../errors/helpers/browsers.ts'
import { removeFixture } from '../sentry/helpers/app.ts'
import { installProject, runPlaywright } from './project.ts'

/* The project's real `playwright test` in a separate process; the test stand and the "foreign" server are
   here. The foreign one does not listen on loopback: without the block the browser would reach it, and the
   test would see the request. */

setDefaultTimeout(180_000)

const address = Object.values(networkInterfaces())
  .flat()
  .find((found) => found?.family === 'IPv4' && !found.internal)?.address

const reached: string[] = []

function serve(hostname: string, answer: (path: string) => Response) {
  return Bun.serve({
    port: 0,
    hostname,
    fetch(request, server) {
      const { pathname } = new URL(request.url)
      if (hostname === '0.0.0.0') reached.push(pathname)
      if (pathname === '/refused') return new Response('сессии нет', { status: 401 })
      return server.upgrade(request) ? undefined : answer(pathname)
    },
    websocket: { message: (socket, message) => void socket.send(message) },
  })
}

const cors = { 'access-control-allow-origin': '*', 'content-type': 'text/html; charset=utf-8' }

const stand = serve('127.0.0.1', (path) => {
  if (path === '/missing') return new Response('нет такого', { status: 404, headers: cors })
  if (path === '/worker.js') {
    return new Response("onmessage = ({ data }) => { new WebSocket(data).onclose = () => postMessage('') }", {
      headers: { 'content-type': 'text/javascript' },
    })
  }
  if (path === '/csp')
    return new Response('<!doctype html>', { headers: { ...cors, 'content-security-policy': "img-src 'none'" } })
  return new Response(path === '/hello' ? 'привет' : '<!doctype html><body>стенд</body>', { headers: cors })
})
const other = serve('0.0.0.0', () => new Response('чужой ответ', { headers: cors }))

let dir: string

beforeAll(async () => {
  if (address === undefined) throw new Error('у машины нет адреса кроме loopback: «чужой» сервер не поднять')
  dir = await installProject('e2e', ['@playwright/test'])
})

afterAll(async () => {
  await Promise.all([stand.stop(true), other.stop(true)])
  await removeFixture(dir)
})

async function playwright(files: string[], env: Record<string, string> = {}) {
  reached.length = 0
  const { code, tests, errors } = await runPlaywright(dir, files, {
    STAND_URL: `http://127.0.0.1:${String(stand.port)}`,
    FOREIGN: `${String(address)}:${String(other.port)}`,
    ...env,
  })
  const outcomes = tests.map(({ title, status, errors: found }) => [title, { status, errors: found }] as const)
  return { code, errors, tests: Object.fromEntries(outcomes) }
}

describe('браузер не выходит за пределы стенда', () => {
  test('свои запросы, подмены самого теста и названные им ошибки проходят', async () => {
    const { code, tests } = await playwright(['clean'])
    for (const [title, outcome] of Object.entries(tests))
      expect([title, outcome]).toEqual([title, { status: 'passed', errors: '' }])
    expect(Object.keys(tests)).toHaveLength(4)
    expect(code).toBe(0)
    expect(reached).toEqual([])
  })

  test('чужой запрос, ошибка страницы и console.error роняют тест, и наружу ничего не уходит', async () => {
    const { code, tests } = await playwright(['bad'])
    const origin = `http://${String(address)}:${String(other.port)}`
    const socket = `ws://${String(address)}:${String(other.port)}`
    for (const [title, problem] of [
      ['чужой запрос', `чужой запрос: GET ${origin}/fetch`],
      ['чужой сокет', `чужой websocket: ${socket}/websocket`],
      ['переход на чужой адрес', `чужой запрос: GET ${origin}/navigation`],
      ['непойманная ошибка', 'взрыв на странице'],
      ['console.error', 'ошибка в консоли'],
      ['список ожидаемого не переживает тест', 'ожидаемая только первым'],
      ['в своём newContext', `чужой запрос: GET ${origin}/context`],
      ['в browser.newPage', `чужой запрос: GET ${origin}/new-page`],
      ['в браузере, который тест запустил сам', `чужой запрос: GET ${origin}/launched`],
      ['первый тест после beforeAll', `чужой запрос: GET ${origin}/before-all`],
    ] as const) {
      expect([title, tests[title]?.status]).toEqual([title, 'failed'])
      expect(tests[title]?.errors).toContain('Страница сделала то, чего не должна')
      expect(tests[title]?.errors).toContain(problem)
    }
    expect(tests['называет свою ошибку']?.status).toBe('passed')
    expect(tests['в браузере, который тест запустил сам']?.errors).toContain(
      `чужой websocket: ${socket}/launched-socket`,
    )
    expect(code).toBe(1)
    expect(reached).toEqual([])
  })

  test('после последнего теста воркера чужой запрос всё равно роняет прогон', async () => {
    const { code, tests, errors } = await playwright(['late'])
    expect(tests['последний тест воркера']?.status).toBe('passed')
    expect(errors).toContain('/after-all')
    expect(code).toBe(1)
  })

  test('свои аргументы Chromium складываются с запретом', async () => {
    const { tests } = await playwright(['args'])
    expect(tests['имя, направленное проектом на стенд, — стенд']).toEqual({ status: 'passed', errors: '' })
    expect(tests['запрет при своих аргументах остаётся']?.errors).toContain('/args-socket')
    expect(reached).toEqual([])
  })

  test.each([
    ['allow', () => ({ ALLOW: String(address) })],
    ['хранилище стенда', () => ({ STORAGE_HOST: `${String(address)}:${String(other.port)}` })],
  ] as const)('открывает %s', async (_name, env) => {
    const { code, tests } = await playwright(['allow'], env())
    expect(tests['названный чужой адрес открыт']).toEqual({ status: 'passed', errors: '' })
    expect(reached).toEqual(['/allowed', '/allowed-socket'])
    expect(code).toBe(0)
  })
})

describe('что браузер пишет в консоль сам', () => {
  test.each(engines.map(({ name }) => name))(
    '%s: отказ своего сервера не роняет, а те же слова страницы, чужой сокет и CSP роняют',
    async (engine) => {
      const { tests } = await playwright(['refusal'], { ENGINE: engine })
      expect(tests['отказ своего сервера ресурсу и сокету']).toEqual({ status: 'passed', errors: '' })
      for (const [title, problem] of [
        ['слова браузера о ресурсе от самой страницы', 'Failed to load resource: выдумка страницы'],
        ['слова браузера о сокете от самой страницы', "/refused' failed: выдумка страницы"],
        ['чужой сокет из воркера', 'wss://nowhere.invalid/from-worker'],
        ['сообщение браузера не об отказе сервера', 'Content Security Policy'],
      ] as const) {
        expect([title, tests[title]?.status]).toEqual([title, 'failed'])
        expect(tests[title]?.errors).toContain(problem)
      }
    },
  )
})
