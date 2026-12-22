import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import {
  buildFixture,
  installFixture,
  removeFixture,
  type RunningServer,
  startDev,
  startServer,
} from './helpers/fixture.ts'

/* Заголовки проверяются на собранном сервере: там и статика, и рендерер Nuxt, и `routeRules`, и хуки плагинов проекта. */

const BUILD_TIMEOUT_MS = 120_000
const FIXTURE = join(import.meta.dirname, 'fixtures', 'headers')

const NAMES = [
  'x-content-type-options',
  'referrer-policy',
  'strict-transport-security',
  'content-security-policy',
  'x-frame-options',
  'accept-ch',
  'critical-ch',
  'x-powered-by',
]

/* Заголовки ответа из списка выше; `null` — заголовка нет. */
async function headersOf(server: RunningServer, path: string): Promise<[number, Record<string, string | null>]> {
  const response = await fetch(server.origin + path)
  await response.arrayBuffer()
  return [response.status, Object.fromEntries(NAMES.map((name) => [name, response.headers.get(name)]))]
}

const SECURE = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=63072000',
  'content-security-policy': "frame-ancestors 'self'",
  'x-frame-options': 'SAMEORIGIN',
  'accept-ch': null,
  'critical-ch': null,
  'x-powered-by': null,
}

const directories: string[] = []
const servers: RunningServer[] = []

async function install(): Promise<string> {
  const dir = await installFixture([], { fixture: FIXTURE, extra: ['@nuxt/kit'] })
  directories.push(dir)
  return dir
}

afterAll(async () => {
  for (const server of servers) server.kill('SIGKILL')
  await Promise.all(directories.map(removeFixture))
})

describe('заголовки по умолчанию', () => {
  let server: RunningServer

  beforeAll(async () => {
    const dir = await install()
    await buildFixture(dir)
    server = await startServer(dir)
    servers.push(server)
  }, BUILD_TIMEOUT_MS)

  test('страница: защита, подсказка Windows и нет метки Nuxt', async () => {
    expect(await headersOf(server, '/')).toEqual([200, { ...SECURE, 'accept-ch': 'Sec-CH-UA-Platform-Version' }])
  })

  test.each([
    ['ответ API', '/api/data'],
    ['файл из public', '/asset.txt'],
  ])('%s: защита без подсказки', async (_, path) => {
    expect(await headersOf(server, path)).toEqual([200, SECURE])
  })

  /* Ответы об ошибке Nuxt сам делает строже — их и оставляем, добавляя только недостающее. */
  test('404 с JSON: строгие заголовки обработчика ошибок на месте, HSTS добавлен', async () => {
    expect(await headersOf(server, '/api/missing')).toEqual([
      404,
      {
        ...SECURE,
        'referrer-policy': 'no-referrer',
        'content-security-policy': "script-src 'none'; frame-ancestors 'none';",
        'x-frame-options': 'DENY',
      },
    ])
  })

  test('404 со страницей ошибки: те же заголовки, что у страницы', async () => {
    expect(await headersOf(server, '/_nuxt/missing.js')).toEqual([
      404,
      { ...SECURE, 'accept-ch': 'Sec-CH-UA-Platform-Version' },
    ])
  })

  /* Две политики браузер исполняет обе: чужая про своё, наша — про фрейм. */
  test('заголовки ручки остаются, а к её политике без frame-ancestors добавляется вторая — только с ним', async () => {
    expect(await headersOf(server, '/api/own')).toEqual([
      200,
      {
        ...SECURE,
        'referrer-policy': 'origin',
        'content-security-policy': "default-src 'self', frame-ancestors 'self'",
        'x-powered-by': 'my-app',
      },
    ])
  })

  test('своя политика с frame-ancestors: X-Frame-Options её не сужает', async () => {
    expect(await headersOf(server, '/api/embedded')).toEqual([
      200,
      {
        ...SECURE,
        'content-security-policy': "default-src 'self'; frame-ancestors https://client.example.com",
        'x-frame-options': null,
      },
    ])
  })

  test('свой X-Frame-Options не ослабляется нашим frame-ancestors', async () => {
    expect(await headersOf(server, '/api/framed')).toEqual([
      200,
      { ...SECURE, 'content-security-policy': null, 'x-frame-options': 'DENY' },
    ])
  })

  test('заголовки из routeRules остаются', async () => {
    expect(await headersOf(server, '/api/ruled')).toEqual([
      200,
      { ...SECURE, 'referrer-policy': 'no-referrer', 'content-security-policy': null, 'x-frame-options': 'DENY' },
    ])
  })

  test('заголовок из middleware остаётся', async () => {
    expect(await headersOf(server, '/api/middleware')).toEqual([200, { ...SECURE, 'referrer-policy': 'same-origin' }])
  })

  test('плагин проекта главнее и когда перезаписывает, и когда ставит только отсутствующий', async () => {
    expect(await headersOf(server, '/api/plugin')).toEqual([
      200,
      { ...SECURE, 'referrer-policy': 'unsafe-url', 'strict-transport-security': 'max-age=1' },
    ])
  })
})

describe('проект со своим входом сервера и чужим фреймом', () => {
  test(
    'заголовки ставятся и без входа пакета, а с чужим адресом в списке нет X-Frame-Options',
    async () => {
      const dir = await install()
      await buildFixture(dir, {
        server: false,
        headers: { frameAncestors: ["'self'", 'https://client.example.com'] },
      })
      /* Вход пресета слушает `HOST` из окружения, а `localhost` здесь — только `::1`. */
      const server = await startServer(dir, { HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' })
      servers.push(server)

      expect(server.output()).not.toContain('[nuxt-stack]')
      /* `X-Frame-Options` чужой адрес не выразит: без второй политики ручку со своей CSP не защищало бы ничего. */
      const [, own] = await headersOf(server, '/api/own')
      expect([own['content-security-policy'], own['x-frame-options']]).toEqual([
        "default-src 'self', frame-ancestors 'self' https://client.example.com",
        null,
      ])
      expect(await headersOf(server, '/')).toEqual([
        200,
        {
          ...SECURE,
          'content-security-policy': "frame-ancestors 'self' https://client.example.com",
          'x-frame-options': null,
          'accept-ch': 'Sec-CH-UA-Platform-Version',
        },
      ])
    },
    BUILD_TIMEOUT_MS,
  )
})

describe('dev-сервер', () => {
  test(
    'заголовки те же, но без HSTS: адрес dev открывают и через туннель',
    async () => {
      const server = await startDev(await install(), {})
      servers.push(server)

      expect(await headersOf(server, '/api/data')).toEqual([200, { ...SECURE, 'strict-transport-security': null }])
    },
    BUILD_TIMEOUT_MS,
  )
})
