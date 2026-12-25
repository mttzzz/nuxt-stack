import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkHealth } from '../../src/test/stack/health.ts'
import { laneService } from '../../src/test/stack/index.ts'

/* What the test stand concludes from a single response from the port. */

const root = mkdtempSync(join(tmpdir(), 'health-'))
const answers: Record<string, () => Response> = {}
const server = Bun.serve({
  port: 0,
  fetch: ({ url }) => answers[new URL(url).pathname]?.() ?? new Response('нет', { status: 404 }),
})
const host = `http://127.0.0.1:${server.port}`
const headers = { 'x-app-build-id': 'current' }

beforeAll(() => {
  mkdirSync(join(root, '.output/public/_nuxt/builds'), { recursive: true })
  writeFileSync(join(root, '.output/public/_nuxt/builds/latest.json'), '{ "id": "current" }')
})
afterAll(async () => {
  await server.stop(true)
  rmSync(root, { recursive: true, force: true })
})

describe('checkHealth', () => {
  it.each<[string, () => Response, object]>([
    ['готов', () => Response.json({ status: 'ready' }, { headers }), { state: 'ready' }],
    [
      'ещё поднимается',
      () => Response.json({ status: 'starting' }, { status: 503, headers }),
      { state: 'waiting', problem: expect.stringContaining('503 {"status":"starting"}') },
    ],
    [
      'отвечает JSON, но не «готов»',
      () => Response.json({ status: 'ok' }, { headers }),
      { state: 'waiting', problem: expect.stringContaining('нет status "ready"') },
    ],
    [
      'осиротевший сервер прошлой сборки',
      () => Response.json({ status: 'ready' }, { headers: { 'x-app-build-id': 'old' } }),
      { state: 'broken', problem: expect.stringContaining('сервер держит old, на диске current') },
    ],
    [
      'чужой сервер без подписи сборки',
      () => Response.json({ status: 'ready' }),
      { state: 'broken', problem: expect.stringContaining('нет заголовка x-app-build-id') },
    ],
    [
      'ручки нет, и SPA отдала вместо неё оболочку с кодом 200',
      () => new Response('<!DOCTYPE html>', { headers: { ...headers, 'content-type': 'text/html' } }),
      { state: 'broken', problem: expect.stringContaining('/api/health/ready: такой ручки в проекте нет') },
    ],
  ])('%s', async (_, answer, expected) => {
    answers['/api/health/ready'] = answer
    expect(await checkHealth(root, host, '/api/health/ready')).toMatchObject(expected)
  })

  it('своей пробе проекта достаточно любого JSON', async () => {
    answers['/api/ping'] = () => Response.json({ pong: true }, { headers })
    expect(await checkHealth(root, host, '/api/ping')).toEqual({ state: 'ready' })
  })

  it('на порту никого', async () => {
    const health = await checkHealth(root, 'http://127.0.0.1:1', '/api/health/ready')
    expect(health).toMatchObject({ state: 'absent', problem: expect.stringContaining('bun run test:server') })
  })
})

describe('laneService', () => {
  const imgproxy = laneService('imgproxy', 'NUXT_IMGPROXY_URL')

  it('сосед жив', async () => {
    answers['/health'] = () => new Response('ok')
    expect(await imgproxy({ NUXT_IMGPROXY_URL: host })).toBeUndefined()
  })

  it('сосед спит, отвечает ошибкой или не настроен — сообщение называет его и что делать', async () => {
    answers['/health'] = () => new Response('', { status: 502 })
    expect(await imgproxy({ NUXT_IMGPROXY_URL: host })).toBe(`imgproxy на ${host} ответил 502 на /health`)
    expect(await imgproxy({ NUXT_IMGPROXY_URL: 'http://127.0.0.1:1' })).toContain('возвращает только lane up')
    expect(await imgproxy({})).toBe('imgproxy: NUXT_IMGPROXY_URL не задан в .env.test')
  })
})
