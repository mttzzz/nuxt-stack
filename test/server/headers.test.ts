import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { hideFromSearch, searchPolicy } from '../../src/server/search.ts'
import {
  buildFixture,
  installFixture,
  removeFixture,
  type RunningServer,
  startDev,
  startServer,
} from './helpers/fixture.ts'

/* Headers are checked on the built server: it has static files, the Nuxt renderer, `routeRules` and the project's plugin hooks. */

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
  'x-robots-tag',
]

/* Response headers from the list above; `null` means the header is absent. */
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
  'x-robots-tag': null,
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

  /* Nuxt itself makes error responses stricter: we keep those and add only what is missing. */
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

  /* The browser enforces both policies: the other one covers its own matters, ours covers framing. */
  test('заголовки ручки остаются, а к её политике без frame-ancestors добавляется вторая — только с ним', async () => {
    expect(await headersOf(server, '/api/own')).toEqual([
      200,
      {
        ...SECURE,
        'referrer-policy': 'origin',
        'content-security-policy': "default-src 'self', frame-ancestors 'self'",
        'x-powered-by': 'my-app',
        'x-robots-tag': 'noarchive',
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
      /* The preset's entry listens on `HOST` from the environment, and `localhost` here is only `::1`. */
      const server = await startServer(dir, { HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' })
      servers.push(server)

      expect(server.output()).not.toContain('[nuxt-stack]')
      /* `X-Frame-Options` cannot express a foreign origin: without a second policy nothing would protect an endpoint with its own CSP. */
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

describe('поиск видит одну страницу', () => {
  let server: RunningServer
  const robotsTag = async (path: string) => (await fetch(server.origin + path)).headers.get('x-robots-tag')

  beforeAll(async () => {
    const dir = await install()
    await buildFixture(dir, { config: { search: ['/about'] } })
    server = await startServer(dir)
    servers.push(server)
  }, BUILD_TIMEOUT_MS)

  test.each([
    ['страница', '/'],
    ['вложенная в открытую', '/about/team'],
    ['ответ API', '/api/data'],
    ['файл из public', '/asset.txt'],
    ['отказ', '/api/missing'],
  ])('%s: закрыта', async (_name, path) => {
    expect(await robotsTag(path)).toBe('noindex, nofollow')
  })

  test.each(['/about', '/about/', '/about?from=mail'])('%s: открыта', async (path) => {
    expect(await robotsTag(path)).toBeNull()
  })

  test('свой заголовок ручки остаётся', async () => {
    expect(await robotsTag('/api/own')).toBe('noarchive')
  })

  test('robots.txt пускает поисковик прочесть запрет, а остальных — только к открытой странице и её файлам', async () => {
    const response = await fetch(`${server.origin}/robots.txt`)
    expect([response.status, response.headers.get('content-type')]).toEqual([200, 'text/plain; charset=utf-8'])
    expect(await response.text()).toBe(`User-agent: Googlebot
User-agent: Bingbot
User-agent: Yandex
User-agent: DuckDuckBot
Allow: /

User-agent: *
Allow: /about
Allow: /_nuxt/
Disallow: /
`)
  })
})

test('закрыт весь сайт — остальных сборщиков не пускаем никуда', () => {
  expect(searchPolicy([], '/_nuxt/').robots).toEndWith('\n\nUser-agent: *\nDisallow: /\n')
})

test.each([
  ['слеш на конце', '/about/', '/about'],
  ['кириллица', '/о-компании', '/о-компании'],
  ['пробел', '/our team', '/our%20team'],
])('путь записан как в адресной строке (%s) — страница открыта', (_name, path, asked) => {
  const headers = new Headers()
  hideFromSearch(headers, new URL(asked, 'https://example.com').href, searchPolicy([path], '/_nuxt/'))
  expect(headers.get('x-robots-tag')).toBeNull()
})

test(
  'свой robots.txt при закрытом поиске — ошибка сборки',
  async () => {
    const dir = await install()
    await Bun.write(join(dir, 'public/robots.txt'), 'User-agent: *\nDisallow: /\n')
    await expect(buildFixture(dir, { config: { search: false } })).rejects.toThrow('удалите файл, его отдаёт пакет')
  },
  BUILD_TIMEOUT_MS,
)

describe('dev-сервер', () => {
  test(
    'заголовки те же, но без HSTS: адрес dev открывают и через туннель; the ban on search is in the markup too',
    async () => {
      const server = await startDev(await install(), { config: { search: false } })
      servers.push(server)

      expect(await headersOf(server, '/api/data')).toEqual([
        200,
        { ...SECURE, 'strict-transport-security': null, 'x-robots-tag': 'noindex, nofollow' },
      ])
      expect(await (await fetch(server.origin)).text()).toContain('<meta name="robots" content="noindex, nofollow">')
    },
    BUILD_TIMEOUT_MS,
  )
})
