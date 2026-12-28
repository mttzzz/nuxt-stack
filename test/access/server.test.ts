import { beforeEach, describe, expect, mock, test } from 'bun:test'

import { defineHandler, H3, type H3Event, HTTPError, readBody } from 'nitro/h3'

import { defineAbility, permission } from '../../src/access/index.ts'
import {
  authenticate,
  authorize,
  defineAuthenticatedEventHandler,
  defineProtectedEventHandler,
  defineSessionPlugin,
  protect,
  refuseUnstorable,
  type SessionRead,
} from '../../src/access/server/index.ts'
import { createAppError } from '../../src/errors/server.ts'

/* Wrappers on a real h3 app: what the browser gets for each outcome of a session read. app.test.ts checks the whole Nitro build. */

const viewUsers = permission('viewUsers')
const ownPartner = defineAbility((user, partnerId: string) => user.id === partnerId, 'Это не ваш партнёр')

const RENEWED = 'session=renewed; Path=/; HttpOnly'
const viewer = { id: 'u1', name: 'Имя', permissions: ['viewUsers'] }

/* Every request by the checker extends the session: the new cookie must go out with any response to a signed-in user. */
const session = (user: object | null, fields = {}): SessionRead => ({
  headers: new Headers([
    ['set-cookie', RENEWED],
    ['set-cookie', 'session_data=; Max-Age=0'],
    ['cache-control', 'no-store'],
  ]),
  response: user && { user, session: { id: 's1', token: 'token-1', ...fields } },
})

const read = mock<(headers: Headers) => Promise<SessionRead>>()
const isBanned = mock<(user: object) => boolean>()
const onReadFailure = mock()
defineSessionPlugin({ read, isBanned, onReadFailure })()

beforeEach(() => {
  read.mockReset()
  read.mockResolvedValue(session(viewer))
  isBanned.mockImplementation((user) => 'banned' in user)
  onReadFailure.mockReset()
})

interface Answer {
  status: number
  body: unknown
  cookies: string[]
  retryAfter: string | null
}

async function send(
  handler: Parameters<H3['all']>[1],
  init?: RequestInit,
  prepare?: (event: H3Event) => void,
): Promise<Answer> {
  const app = new H3({ silent: true }).all('/api/x', handler)
  if (prepare !== undefined) app.use(prepare)
  const response = await app.fetch(new Request('http://app.example.com/api/x', init))
  return {
    status: response.status,
    body: await response.json(),
    cookies: response.headers.getSetCookie(),
    retryAfter: response.headers.get('retry-after'),
  }
}

const COOKIES = [RENEWED, 'session_data=; Max-Age=0']
const refused = (status: number, code: string, message: string) => ({
  status,
  body: { status, statusCode: status, message, data: { code } },
})

describe('кто пришёл — что ответила ручка', () => {
  const handler = defineProtectedEventHandler(viewUsers, async ({ context }) => ({
    id: context.user.id,
    session: context.session,
  }))

  test('вошёл, право есть — ручка, а в контексте — пользователь и сессия', async () => {
    expect(await send(handler)).toEqual({
      status: 200,
      body: { id: 'u1', session: { id: 's1', token: 'token-1', impersonatedBy: null } },
      cookies: COOKIES,
      retryAfter: null,
    })
  })

  test('вошёл, права нет — 403 с текстом способности', async () => {
    read.mockResolvedValue(session({ id: 'u2', permissions: [] }))
    expect(await send(handler)).toEqual({
      ...refused(403, 'FORBIDDEN', 'У вас нет доступа к этому ресурсу'),
      cookies: COOKIES,
      retryAfter: null,
    })
  })

  test.each([
    ['сессии нет', null],
    ['пользователь удалён', { permissions: [] }],
    ['id — не строка', { id: 7, permissions: ['viewUsers'] }],
  ])('гость (%s) — 401', async (_name, user) => {
    read.mockResolvedValue(session(user))
    expect(await send(handler)).toEqual({
      ...refused(401, 'UNAUTHORIZED', 'Требуется авторизация'),
      cookies: [],
      retryAfter: null,
    })
  })

  test.each([
    ['Better Auth', { name: 'APIError', status: 'UNAUTHORIZED', statusCode: 401 }],
    ['h3', { status: 401 }],
  ])('сессию удалили, пока её продлевали (401 от %s) — гость, а не сбой', async (_name, fields) => {
    read.mockRejectedValue(Object.assign(new Error('Failed to get session'), fields))
    expect(await send(handler)).toMatchObject(refused(401, 'UNAUTHORIZED', 'Требуется авторизация'))
    expect(onReadFailure).not.toHaveBeenCalled()
  })

  test('заблокирован — 403, хотя право у него есть', async () => {
    read.mockResolvedValue(session({ ...viewer, banned: true }))
    expect(await send(handler)).toEqual({
      ...refused(403, 'ACCOUNT_BANNED', 'Ваш аккаунт заблокирован'),
      cookies: COOKIES,
      retryAfter: null,
    })
  })

  test('проверка блокировки ответила не true/false (дата, обещание) — заблокирован, а не пропущен', async () => {
    isBanned.mockReturnValue(JSON.parse('"2030-01-01"'))
    expect(await send(handler)).toMatchObject(refused(403, 'ACCOUNT_BANNED', 'Ваш аккаунт заблокирован'))
  })

  test.each([
    ['база', Object.assign(new Error('connect'), { code: 'ECONNREFUSED' })],
    ['отказ Better Auth', Object.assign(new Error('x'), { status: 'INTERNAL_SERVER_ERROR', statusCode: 500 })],
    ['ошибка в коде', new TypeError('undefined is not a function')],
    ['брошена строка', 'boom'],
  ])('прочитать не удалось (%s) — 503 с Retry-After: это не «не вошёл»', async (_name, cause) => {
    read.mockRejectedValue(cause)
    expect(await send(handler)).toEqual({
      ...refused(503, 'SESSION_UNAVAILABLE', 'Сервис временно недоступен, попробуйте ещё раз через минуту'),
      cookies: [],
      retryAfter: '5',
    })
  })

  test('способность упала — 500, и причина наружу не уходит', async () => {
    const broken = defineAbility(() => {
      throw new Error('SECRET')
    })
    const answer = await send(defineProtectedEventHandler(broken, () => 'открыто'))
    expect(answer.status).toBe(500)
    expect(JSON.stringify(answer.body)).not.toContain('SECRET')
  })
})

describe('defineAuthenticatedEventHandler и второй шаг', () => {
  const handler = defineAuthenticatedEventHandler((event) => {
    authorize(event, ownPartner, 'u1')
    return { id: event.context.user.id }
  })

  test('пускает любого, кто вошёл; authorize внутри отказывает текстом способности', async () => {
    read.mockResolvedValue(session({ id: 'u1', permissions: [] }))
    expect(await send(handler)).toMatchObject({ status: 200, body: { id: 'u1' } })
    read.mockResolvedValue(session({ id: 'u2', permissions: [] }))
    expect(await send(handler)).toMatchObject({ ...refused(403, 'FORBIDDEN', 'Это не ваш партнёр'), cookies: COOKIES })
  })

  test.each([
    ['гость', () => read.mockResolvedValue(session(null)), 401],
    ['заблокированный', () => read.mockResolvedValue(session({ ...viewer, banned: true })), 403],
    ['сессию не прочитать', () => read.mockRejectedValue(new Error('x')), 503],
  ])('%s до ручки не доходит', async (_name, arrange, status) => {
    arrange()
    const inner = mock()
    expect((await send(defineAuthenticatedEventHandler(inner))).status).toBe(status)
    expect(inner).not.toHaveBeenCalled()
  })
})

describe('чтение сессии', () => {
  test('одно на запрос, сколько бы проверок в нём ни было; следующий запрос читает заново', async () => {
    const handler = defineProtectedEventHandler(viewUsers, async (event) => {
      await Promise.all([protect(event, viewUsers), authenticate(event)])
      return { ok: true }
    })
    expect((await send(handler, { headers: { cookie: 'session=a' } })).cookies).toEqual(COOKIES)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read.mock.calls[0]?.[0].get('cookie')).toBe('session=a')

    await send(handler)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test('готовому пользователю в контексте обёртка не верит', async () => {
    /* A forgotten old plugin: it knows nothing about bans or read failures. */
    const legacy = ({ context }: H3Event): void => {
      Object.assign(context, { user: { ...viewer, id: 'admin' }, session: { token: 'legacy' } })
    }
    const seen = mock((event: H3Event) => ({ ...event.context }))
    read.mockResolvedValue(session(null))
    expect((await send(defineProtectedEventHandler(viewUsers, seen), undefined, legacy)).status).toBe(401)
    expect(seen).not.toHaveBeenCalled()

    read.mockResolvedValue(session(viewer, { impersonatedBy: 'support' }))
    expect(await send(defineProtectedEventHandler(viewUsers, seen), undefined, legacy)).toMatchObject({
      body: { user: { id: 'u1' }, session: { id: 's1', token: 'token-1', impersonatedBy: 'support' } },
    })
  })

  test('после отказа готового пользователя в контексте нет: дальше его приняли бы за вошедшего', async () => {
    read.mockResolvedValue(session(null))
    const answer = await send(async (event) => {
      Object.assign(event.context, { user: viewer })
      await authenticate(event).catch(() => {})
      return { user: event.context.user ?? null }
    })
    expect(answer.body).toEqual({ user: null })
  })

  test('ручка без обёртки сессию не читает', async () => {
    expect(await send(() => ({ ok: true }))).toMatchObject({ status: 200, cookies: [] })
    expect(read).not.toHaveBeenCalled()
  })
})

test('a read says what it has cost and how long to rest, beside what the handler says itself; a write does not', async () => {
  const handler = defineAuthenticatedEventHandler(async ({ res }) => {
    res.headers.set('server-timing', 'own;dur=1')
    await Bun.sleep(30)
    return new Response('{}')
  })
  const app = new H3({ silent: true }).all('/api/timed', handler)
  const timing = async (method: string) => {
    const response = await app.fetch(new Request('http://app.example.com/api/timed', { method }))
    return response.headers.get('server-timing')
  }
  const [own, run, rest] = (await timing('GET'))!.split(', ')
  expect(own).toBe('own;dur=1')
  expect(Number(/^run;dur=(?<ms>[\d.]+)$/u.exec(run!)!.groups!.ms)).toBeWithin(29, 200)
  expect(Number(/^rest;dur=(?<ms>\d+)$/u.exec(rest!)!.groups!.ms)).toBeWithin(116, 800)
  expect(await timing('POST')).toBe('own;dur=1')
})

test('продлённая cookie уходит и с готовым Response ручки, и с её собственным отказом', async () => {
  const file = defineAuthenticatedEventHandler(() =>
    Response.json({ ok: true }, { headers: { 'set-cookie': 'own=1' } }),
  )
  const missing = defineAuthenticatedEventHandler(() => {
    throw new HTTPError({ status: 404, message: 'нет такого' })
  })
  expect(await send(file)).toMatchObject({ status: 200, cookies: expect.arrayContaining([...COOKIES, 'own=1']) })
  expect(await send(missing)).toMatchObject({ status: 404, cookies: COOKIES })
})

test('тело читается один раз: второе чтение — громкая ошибка, а не пустое тело', async () => {
  const twice = defineAuthenticatedEventHandler(async (event) => [await readBody(event), await readBody(event)])
  const once = defineAuthenticatedEventHandler((event) => readBody(event))
  const init = { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json' } }

  expect(await send(once, init)).toMatchObject({ status: 200, body: { a: 1 } })
  expect((await send(twice, init)).status).toBe(500)
})

const unstorable = (code: string): Error =>
  new Error('Failed query', { cause: Object.assign(new Error('invalid byte sequence'), { code }) })

describe('символ, которого база не хранит', () => {
  const asIs = refused(400, 'BAD_REQUEST', 'Недопустимый символ в запросе')

  test('своя обёртка поверх protect: тот же отказ', async () => {
    const handler = defineHandler(async (event) => {
      const safe = await protect(event, viewUsers)
      return refuseUnstorable(safe, () => Promise.reject(unstorable('22021')))
    })

    expect(await send(handler)).toMatchObject(asIs)
  })

  test.each(['22021', '22P05'])('%s — 400, а не 500, под обеими обёртками', async (code) => {
    const fail = () => Promise.reject(unstorable(code))

    expect(await send(defineAuthenticatedEventHandler(fail))).toMatchObject(asIs)
    expect(await send(defineProtectedEventHandler(viewUsers, fail))).toMatchObject(asIs)
  })

  test('другая ошибка базы — 500, намеренный отказ с такой причиной — как бросили', async () => {
    const other = await send(defineAuthenticatedEventHandler(() => Promise.reject(unstorable('23505'))))
    const own = await send(
      defineAuthenticatedEventHandler(() => {
        throw createAppError({ statusCode: 409, message: 'Своё', cause: unstorable('22021') })
      }),
    )

    expect([other.status, own.status]).toEqual([500, 409])
  })
})
