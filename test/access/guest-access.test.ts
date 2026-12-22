import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { guestAccess, type GuestAccessOptions } from '../../src/test/access.ts'

/* Обход гостем на управляемом сервере: что он зовёт и на что жалуется. Список маршрутов настоящей сборки проверяет app.test.ts. */

const cwd = process.cwd()
const dir = await mkdtemp(join(tmpdir(), 'guest-access-'))
process.chdir(dir)

const GUEST = () => Response.json({ statusCode: 401, data: { code: 'UNAUTHORIZED' } }, { status: 401 })
const NOT_FOUND = () => Response.json({ statusCode: 404 }, { status: 404 })
let calls: string[] = []
let answers: Record<string, () => Response> = {}
const server = Bun.serve({
  port: 0,
  fetch({ method, url }) {
    const call = `${method} ${new URL(url).pathname}`
    calls.push(call)
    return (answers[call] ?? GUEST)()
  },
})

afterAll(async () => {
  process.chdir(cwd)
  await Promise.all([server.stop(true), rm(dir, { recursive: true })])
})

const ROUTES = [
  { route: '/api', method: 'GET' },
  { route: '/api/users', method: 'GET' },
  { route: '/api/users', method: 'POST' },
  { route: '/api/users/:id/avatar', method: 'DELETE' },
  { route: '/api/internal/jobs/:name', method: 'POST' },
  { route: '/api/internal/state', method: 'GET' },
  { route: '/docs', method: 'GET' },
  { route: '/apiary', method: 'GET' },
]
const writeRoutes = async (routes: unknown[]): Promise<void> => {
  await mkdir(join(dir, '.output'), { recursive: true })
  await writeFile(join(dir, '.output/server-routes.json'), JSON.stringify(routes))
}
const visit = (open?: GuestAccessOptions['open']): Promise<void> =>
  guestAccess({ host: server.url.origin, ...(open && { open }) })

beforeEach(async () => {
  calls = []
  answers = {}
  await writeRoutes(ROUTES)
})

test('зовёт каждый маршрут под /api/ каждым его методом; параметры пути непустые', async () => {
  await visit()
  expect(calls.toSorted()).toEqual([
    'DELETE /api/users/1/avatar',
    'GET /api',
    'GET /api/internal/state',
    'GET /api/users',
    'POST /api/internal/jobs/1',
    'POST /api/users',
  ])
})

test('ручка без метода отвечает на любой — и обходится всеми', async () => {
  await writeRoutes([{ route: '/api/proxy/**' }])
  await visit()
  expect(calls.toSorted()).toEqual(['DELETE', 'GET', 'PATCH', 'POST', 'PUT'].map((method) => `${method} /api/proxy/1`))
})

test.each([
  ['/api/files/*', '/api/files/1'],
  ['/api/files/**:path', '/api/files/1'],
  [String.raw`/api/files/:id(\d+)`, '/api/files/1'],
  ['/api/files/:id?', '/api/files/1'],
  ['/api/files/:id.pdf', '/api/files/1.pdf'],
  ['/api/files/:dir/:name', '/api/files/1/1'],
])('шаблон %s → %s', async (route, path) => {
  await writeRoutes([{ route, method: 'GET' }])
  await visit()
  expect(calls).toEqual([`GET ${path}`])
})

describe('открыто гостю не то, что нужно', () => {
  test.each<[string, () => Response, string]>([
    ['ручка ответила', () => Response.json([]), 'гость получил 200'],
    ['403 вместо 401', () => Response.json({ data: { code: 'FORBIDDEN' } }, { status: 403 }), 'гость получил 403'],
    ['401 не от обёртки', () => Response.json({ message: 'no token' }, { status: 401 }), 'гость получил 401'],
    ['перенаправление', () => Response.redirect('/sign-in'), 'гость получил 302'],
    [
      'оболочка приложения',
      () => new Response('<html></html>', { headers: { 'content-type': 'text/html;charset=utf-8' } }),
      'ответила страница приложения (200), а не ручка',
    ],
  ])('%s', async (_name, answer, problem) => {
    answers['POST /api/users'] = answer
    await expect(visit()).rejects.toThrow(`✖ POST /api/users: ${problem}`)
  })

  test('в отчёте — все маршруты сразу', async () => {
    answers['GET /api/users'] = answers['POST /api/users'] = () => Response.json([])
    await expect(visit()).rejects.toThrow(/GET \/api\/users: .+\n.+POST \/api\/users: /u)
  })
})

describe('open', () => {
  test('маршрут и метод, `*` вместо метода, `/**` — всё под префиксом', async () => {
    answers = {
      'GET /api/users': () => Response.json([]),
      'POST /api/internal/jobs/1': NOT_FOUND,
      'GET /api/internal/state': NOT_FOUND,
    }
    await visit({ 'GET /api/users': [200, 'справочник'], '* /api/internal/**': [404, 'внутренний слушатель'] })
  })

  test('точная запись важнее префикса', async () => {
    answers = { 'POST /api/internal/jobs/1': NOT_FOUND, 'GET /api/internal/state': () => Response.json({}) }
    await visit({
      '* /api/internal/**': [404, 'внутренний слушатель'],
      'GET /api/internal/state': [200, 'проба'],
    })
  })

  test('запись про один метод не открывает остальные', async () => {
    answers['POST /api/users'] = () => Response.json([])
    answers['GET /api/users'] = () => Response.json([])
    await expect(visit({ 'GET /api/users': [200, 'справочник'] })).rejects.toThrow('POST /api/users: гость получил 200')
  })

  test.each<[string, NonNullable<GuestAccessOptions['open']>, string]>([
    ['другой статус', { 'GET /api/users': [200, 'справочник'] }, 'GET /api/users: ждали 200, пришло 401'],
    ['такого маршрута нет', { 'GET /api/user': [200, 'опечатка'] }, '«GET /api/user» — такого маршрута нет'],
    ['метода у маршрута нет', { 'PUT /api/users': [200, 'опечатка'] }, '«PUT /api/users» — такого маршрута нет'],
    ['префикс — целыми сегментами', { '* /api/use/**': [200, 'опечатка'] }, '«* /api/use/**» — такого маршрута нет'],
    ['запись без метода', { '/api/users': [200, 'опечатка'] }, '«/api/users» — ожидалось'],
  ])('%s — ошибка', async (_name, open, problem) => {
    await expect(visit(open)).rejects.toThrow(problem)
  })

  test('страница приложения — ошибка, даже если статус ожидаемый', async () => {
    answers['GET /api/users'] = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
    await expect(visit({ 'GET /api/users': [200, 'справочник'] })).rejects.toThrow('страница приложения')
  })
})

test('списка маршрутов нет или он пуст — ошибка, а не «всё закрыто»', async () => {
  await writeRoutes([{ route: '/docs', method: 'GET' }])
  await expect(visit()).rejects.toThrow('нет ни одного маршрута под /api/')
  await rm(join(dir, '.output'), { recursive: true })
  await expect(visit()).rejects.toThrow('соберите проект')
})
