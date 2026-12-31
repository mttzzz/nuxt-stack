import { describe, expect, spyOn, test } from 'bun:test'

import { getCurrentScope } from '@sentry/bun'
import type { BetterAuthPlugin } from 'better-auth'
import { createAuthEndpoint, createAuthMiddleware } from 'better-auth/api'
import { admin, customSession, jwt, organization } from 'better-auth/plugins'
import { DrizzleQueryError } from 'drizzle-orm/errors'

import {
  CLOSED_AUTH_PATHS,
  openPaths,
  portal,
  type PortalOptions,
  rethrowSessionReadFailure,
  REVOKE_OTHER_SESSIONS_PATH,
} from '../../src/better-auth/index.ts'
import { ORIGIN, startServer } from './helpers/server.ts'

/* The real Better Auth is asked what answers from outside: each of its endpoints is called over HTTP. */

const IMPERSONATION = ['/admin/impersonate-user', '/admin/stop-impersonating']
const SIGN_IN = ['/email-otp/send-verification-otp', '/get-session', '/sign-in/email-otp', '/sign-out']

const outage = new DrizzleQueryError('select 1', [], new Error('connect ECONNREFUSED 192.0.2.1:5432'))

/** A plugin from a "new version": an endpoint the portal does not know about yet. */
const novelty = {
  id: 'novelty',
  endpoints: {
    brandNew: createAuthEndpoint('/brand-new', { method: 'GET' }, async () => ({ isNew: true })),
    thing: createAuthEndpoint('/things/:id', { method: 'GET' }, async ({ params }) => ({ id: params.id })),
    thingParts: createAuthEndpoint('/things/:id/parts', { method: 'GET' }, async () => ({ parts: [] })),
    thingArchive: createAuthEndpoint('/things/:id/archive', { method: 'POST' }, async () => ({ isArchived: true })),
    internal: createAuthEndpoint(
      '/internal',
      { method: 'GET', metadata: { SERVER_ONLY: true } },
      async () => 'только серверу',
    ),
  },
} satisfies BetterAuthPlugin

/** This is how OAuth plugins serve metadata: at the domain root, bypassing the endpoints. */
const rootDocument = {
  id: 'root-document',
  async onRequest(request) {
    if (new URL(request.url).pathname !== '/.well-known/document/api/auth') return undefined
    return { response: Response.json({ issuer: ORIGIN }) }
  },
} satisfies BetterAuthPlugin

type Server = ReturnType<typeof startServer>

const cookiesOf = (response: Response): string[] => response.headers.getSetCookie().map((one) => one.split(';', 1)[0]!)

/** The administrator looks with Anna's eyes: his cookies before it, and those of the visit. */
async function startVisit({ call, signIn }: Pick<Server, 'call' | 'signIn'>): Promise<{ own: string; cookie: string }> {
  const own = await signIn('boss@example.com')
  const visit = await call('/admin/impersonate-user', {
    method: 'POST',
    headers: { cookie: own },
    body: { userId: 'anna' },
  })
  /* As a browser keeps them: the last word about a name holds. */
  const jar = new Map([own.split('; '), cookiesOf(visit)].flat().map((one) => [one.split('=', 1)[0]!, one]))
  return { own, cookie: [...jar.values()].filter((one) => !one.endsWith('=')).join('; ') }
}

/** `portal()` that stays silent about closed endpoints. */
const quiet = (options: PortalOptions = {}) => portal({ onClosed: () => undefined, ...options })

/** Endpoints that answer an administrator's request with other than 404. Sign-in comes before each: sign-out is among them. */
async function answering(server: Server): Promise<string[]> {
  const endpoints = Object.values(server.auth.api).flatMap((endpoint) => {
    const { path, options } = endpoint as { path?: string; options?: { method?: string | string[] } }
    return path === undefined ? [] : [options?.method ?? 'GET'].flat().map((method) => ({ path, method }))
  })
  const found = new Set<string>()
  for (const { path, method } of endpoints) {
    const cookie = await server.signIn('boss@example.com')
    const response = await server.call(path.replaceAll(/:\w+/gu, 'x'), {
      method,
      headers: { cookie },
      ...(method !== 'GET' && { body: { userId: 'anna' } }),
    })
    if (response.status !== 404) found.add(path)
    else if (server.auth.options.plugins.some(({ id }) => id === 'nuxt-stack-portal')) {
      expect(await response.text()).toBe('')
    }
  }
  return [...found].toSorted()
}

describe('снаружи отвечает только названное', () => {
  const plugins = [admin(), organization(), jwt(), novelty, customSession(async (data) => data)]

  test('из десятков ручек остаются вход и то, что назвал портал', async () => {
    const before = await answering(startServer(plugins))
    expect(before.length).toBeGreaterThan(60)
    expect(before).toEqual(expect.arrayContaining(['/brand-new', '/list-sessions', '/admin/ban-user', '/token']))

    const server = startServer([quiet({ open: IMPERSONATION }), ...plugins])
    expect(await answering(server)).toEqual([...IMPERSONATION, ...SIGN_IN].toSorted())
  })

  test('без настроек — только вход', async () => {
    expect(await answering(startServer([quiet(), ...plugins]))).toEqual(SIGN_IN)
  })

  test('серверу (`auth.api.*`) закрытая ручка отвечает', async () => {
    const { auth, call } = startServer([quiet(), novelty])
    expect((await call('/brand-new')).status).toBe(404)
    // @ts-expect-error -- the helper's plugin list has no names, and the type does not know the `novelty` endpoint
    expect(await auth.api.brandNew()).toEqual({ isNew: true })
  })

  test('`:имя` — ровно один кусок пути', async () => {
    const { call } = startServer([quiet({ open: ['/things/:id'] }), novelty])
    const status = async (path: string) => (await call(path)).status
    expect(await status('/things/7')).toBe(200)
    expect(await status('/things/7/parts')).toBe(404)
    expect(await status('/things')).toBe(404)
    expect(await status('/things/')).toBe(404)
  })

  test.each([
    '/list-sessions/',
    '//list-sessions',
    '/%6cist-sessions',
    '/LIST-SESSIONS',
    '/get-session/../list-sessions',
  ])('закрытую не открыть написанием: %s', async (path) => {
    const { call, signIn } = startServer([quiet()])
    expect((await call(path, { headers: { cookie: await signIn('anna@example.com') } })).status).toBe(404)
  })

  test('свой `basePath` на открытое не влияет', async () => {
    const { call } = startServer([quiet(), novelty], { basePath: '/auth' })
    expect((await call(`${ORIGIN}/auth/get-session`)).status).toBe(200)
    expect((await call(`${ORIGIN}/auth/brand-new`)).status).toBe(404)
  })

  test('плагин, который отвечает до ручек, тоже за списком; стоять до portal() ему нельзя', async () => {
    const address = `${ORIGIN}/.well-known/document/api/auth`
    expect((await startServer([rootDocument]).call(address)).status).toBe(200)
    expect((await startServer([quiet(), rootDocument]).call(address)).status).toBe(404)
    const named = startServer([portal({ open: ['/.well-known/document/api/auth'] }), rootDocument])
    expect((await named.call(address)).status).toBe(200)

    const misplaced = startServer([rootDocument, portal()])
    await expect(misplaced.call(address)).rejects.toThrow('portal() — первым')
  })
})

describe('onClosed', () => {
  test('забытая ручка названа один раз, сколько бы её ни звали', async () => {
    const closed: string[] = []
    const { call } = startServer([portal({ onClosed: (path) => closed.push(path) }), novelty])
    await call('/brand-new')
    await call('/brand-new/')
    await call('/get-session')
    await call('/revoke-other-sessions', { method: 'POST', body: {} })
    expect(closed).toEqual(['/brand-new', '/revoke-other-sessions'])
  })

  test('ручка с параметром названа шаблоном: в параметре бывает токен', async () => {
    const closed: string[] = []
    const { call } = startServer([portal({ onClosed: (path) => closed.push(path) })])
    await call('/reset-password/secret-1')
    await call('/reset-password/secret-2')
    expect(closed).toEqual(['/reset-password/:token'])
  })

  test('без неё о ручке, которую зовёт своя страница, — warn, своя issue на каждую; о прочих — строка журнала', async () => {
    const lines: string[] = []
    const spies = (['info', 'warn'] as const).map((level) =>
      spyOn(console, level).mockImplementation((...args: unknown[]) => {
        const { fingerprint } = getCurrentScope().getScopeData()
        lines.push([level, ...args, ...fingerprint].join(' '))
      }),
    )
    const { call } = startServer([portal(), novelty])
    const fromPage = { headers: { 'sec-fetch-site': 'same-origin' } }
    /* The scanner asked first; that does not hide the forgotten endpoint. */
    await call('/brand-new')
    await call('/brand-new', { headers: { 'sec-fetch-site': 'cross-site' } })
    await call('/brand-new', fromPage)
    await call('/brand-new', fromPage)
    await call('/things/7', fromPage)
    await call('/made-up', fromPage)
    for (const spy of spies) spy.mockRestore()
    expect(lines).toEqual([
      'info [sign-in] закрытая ручка Better Auth: /brand-new',
      'warn [sign-in] страница зовёт закрытую ручку Better Auth: /brand-new {{ default }} /brand-new',
      'warn [sign-in] страница зовёт закрытую ручку Better Auth: /things/:id {{ default }} /things/:id',
      'info [sign-in] у Better Auth нет такого адреса: /made-up',
    ])
  })

  test('перебор адресов память не занимает и забытую ручку не прячет', async () => {
    const closed: string[] = []
    const { call } = startServer([portal({ onClosed: (path) => closed.push(path) }), novelty])
    for (let index = 0; index < 1000; index += 1) await call(`/guess-${String(index)}`)
    expect(closed.length).toBeLessThanOrEqual(100)
    await call('/brand-new')
    expect(closed.at(-1)).toBe('/brand-new')
  })
})

describe('запрос кода', () => {
  test('предел писем на адрес — из codeQuota', async () => {
    const { askCode, letters } = startServer([portal({ codeQuota: { perHour: 1 } })])
    expect((await askCode('anna@example.com')).status).toBe(200)
    const refused = await askCode('Anna@example.com')
    expect(refused.status).toBe(429)
    expect(await refused.json()).toMatchObject({ code: 'CODE_QUOTA_EXCEEDED' })
    expect(letters).toHaveLength(1)
  })

  test('сессию офис читает сколько нужно: общий предел на адрес — только у остальных ручек', async () => {
    const { call } = startServer([quiet()], { rateLimit: { enabled: true } })
    const headers = { 'x-forwarded-for': '203.0.113.77' }
    const last = async (path: string, method: string): Promise<number> => {
      let status = 0
      for (let count = 0; count < 101; count += 1) ({ status } = await call(path, { method, headers }))
      return status
    }
    expect(await last('/sign-out', 'POST')).toBe(429)
    expect(await last('/get-session', 'GET')).toBe(200)
  })

  test.each([
    ['as it is', []],
    ['with a customSession', [customSession(async (data) => data)]],
  ])('a late read with the cookie of an ended visit leaves the own cookie alone, %s', async (_name, plugins) => {
    const { call, signIn } = startServer([quiet({ open: IMPERSONATION }), admin(), ...plugins], {
      session: { cookieCache: { enabled: true } },
    })
    const { own, cookie } = await startVisit({ call, signIn })
    const back = await call('/admin/stop-impersonating', { method: 'POST', headers: { cookie } })
    expect(cookiesOf(back).some((one) => /session_token=./u.test(one))).toBe(true)

    const late = await call('/get-session?disableCookieCache=true', { headers: { cookie } })
    expect(await late.json()).toBeNull()
    const said = cookiesOf(late)
    expect(said.filter((one) => one.includes('session_token'))).toEqual([])
    /* What the browser keeps of an ended session would still open it. */
    expect(said).toContain('__Secure-better-auth.session_data=')

    /* Signing out takes everything. */
    const out = await call('/sign-out', { method: 'POST', headers: { cookie: own } })
    expect(cookiesOf(out)).toContain('__Secure-better-auth.session_token=')
  })

  test.each<[string, (tables: Record<string, Record<string, unknown>[]>) => void]>([
    ['has signed out elsewhere', ({ session }) => session!.splice(0, 1)],
    ['is gone', ({ user }) => user!.splice(1, 1)],
  ])('a visit ends when the one to return to %s', async (_name, lose) => {
    const { call, signIn, tables } = startServer([quiet({ open: IMPERSONATION }), admin()])
    const { cookie } = await startVisit({ call, signIn })
    const press = () => call('/admin/stop-impersonating', { method: 'POST', headers: { cookie } })
    expect(tables.session).toMatchObject([{ userId: 'boss' }, { userId: 'anna', impersonatedBy: 'boss' }])
    lose(tables)
    const answer = await press()
    expect([answer.status, await answer.json()]).toMatchObject([401, { code: 'UNAUTHORIZED' }])
    /* The visit and both cookies: a reload is a guest's. */
    expect(tables.session!.filter(({ userId }) => userId === 'anna')).toEqual([])
    const said = cookiesOf(answer)
    for (const name of ['session_token', 'admin_session']) expect(said).toContain(`__Secure-better-auth.${name}=`)
    /* A press that is repeated hears the same. */
    expect((await press()).status).toBe(401)
  })

  test('another refusal of the way back stays what it is, and the session with it', async () => {
    const { call, signIn, tables } = startServer([quiet({ open: IMPERSONATION }), admin()])
    const cookie = await signIn('boss@example.com')
    const answer = await call('/admin/stop-impersonating', { method: 'POST', headers: { cookie } })
    expect(answer.status).toBe(400)
    expect(tables.session).toHaveLength(1)
  })

  test('незнакомому и заблокированному — отказ словами', async () => {
    const { askCode, letters } = startServer([portal(), admin()])
    const refusals = [await askCode('nobody@example.com'), await askCode('exile@example.com')]
    expect(refusals.map(({ status }) => status)).toEqual([403, 403])
    expect(await Promise.all(refusals.map((response) => response.json()))).toMatchObject([
      { code: 'EMAIL_NOT_ALLOWED' },
      { code: 'BANNED_USER' },
    ])
    expect(letters).toEqual([])
  })

  test("unknownEmail: 'allow' — открытая регистрация шлёт код, закрытая молча отвечает успехом", async () => {
    const open = startServer([portal({ unknownEmail: 'allow' })], { signUp: true })
    expect((await open.askCode('new@example.com')).status).toBe(200)
    expect(open.letters.map(({ email }) => email)).toEqual(['new@example.com'])

    const closed = startServer([portal({ unknownEmail: 'allow' })])
    expect((await closed.askCode('new@example.com')).status).toBe(200)
    expect(closed.letters).toEqual([])
  })

  test('хук проекта идёт раньше: его отказ квоту не тратит, а поправленный им адрес доходит до письма', async () => {
    const { askCode, letters } = startServer([portal({ codeQuota: { perHour: 1 } })], {
      hooks: {
        before: createAuthMiddleware(async (ctx) => {
          if (ctx.path !== '/email-otp/send-verification-otp') return undefined
          if (ctx.headers?.get('x-moved') === '1') throw ctx.error('BAD_REQUEST', { code: 'EMAIL_CHANGED' })
          ctx.body.email = String(ctx.body.email).replace('+work@', '@')
          return undefined
        }),
      },
    })
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await askCode('anna@example.com', { 'x-moved': '1' })).status).toBe(400)
    }
    expect((await askCode('anna+work@example.com')).status).toBe(200)
    expect(letters.map(({ email }) => email)).toEqual(['anna@example.com'])
    expect((await askCode('anna@example.com')).status).toBe(429)
  })

  test('база молчит — 503 со словами, а не пустой 500', async () => {
    const { askCode, tables } = startServer([portal()])
    Object.defineProperty(tables, 'user', {
      get: () => {
        throw outage
      },
    })
    const response = await askCode('anna@example.com')
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('5')
    expect(await response.json()).toMatchObject({ code: 'SESSION_UNAVAILABLE' })
  })
})

test.each([
  ['раньше', (session: BetterAuthPlugin) => [portal(), admin(), session]],
  ['позже', (session: BetterAuthPlugin) => [portal(), session, admin()]],
])('сбой базы в customSession остаётся 503: плагин сессии стоит %s других', async (_name, order) => {
  let isDown = false
  const session = customSession(async (data) => {
    if (isDown) return Promise.reject(outage).catch(rethrowSessionReadFailure)
    return { ...data, permissions: ['viewUsers'] }
  })
  const { call, signIn } = startServer(order(session))
  const headers = { cookie: await signIn('anna@example.com') }
  expect(await (await call('/get-session', { headers })).json()).toMatchObject({ permissions: ['viewUsers'] })
  isDown = true
  const response = await call('/get-session', { headers })
  expect(response.status).toBe(503)
  expect(response.headers.get('retry-after')).toBe('5')
  expect(await response.json()).toMatchObject({ code: 'SESSION_UNAVAILABLE' })
})

describe('адрес клиента', () => {
  const FORGED = '203.0.113.9'
  const REAL = '198.51.100.9'
  const sessionAddress = async (server: Server, headers: Record<string, string>) => {
    await server.signIn('anna@example.com', headers)
    return server.tables.session?.at(-1)?.ipAddress
  }

  test('последний элемент X-Forwarded-For, а не тот, что прислал клиент', async () => {
    const headers = { 'x-forwarded-for': `${FORGED}, ${REAL}`, 'x-real-ip': FORGED }
    expect(await sessionAddress(startServer([portal()]), headers)).toBe(REAL)
  })

  test('своя настройка проекта главнее и с пакетной не складывается', async () => {
    const own = { ipAddressHeaders: ['x-own-address'] }
    const server = startServer([portal()], { advanced: { ipAddress: own } })
    expect((await server.auth.$context).options.advanced?.ipAddress).toEqual(own)
    const headers = { 'x-forwarded-for': FORGED, 'x-own-address': REAL }
    expect(await sessionAddress(server, headers)).toBe(REAL)
  })
})

describe('openPaths', () => {
  test('называет всё, что отвечает снаружи', async () => {
    const { auth } = startServer([
      portal({ open: [...IMPERSONATION, '/things/:id', '/things/7/archive', '/.well-known/document/api/auth'] }),
      admin(),
      novelty,
      rootDocument,
    ])
    expect(await openPaths(auth)).toEqual(
      [...IMPERSONATION, ...SIGN_IN, '/.well-known/document/api/auth', '/things/7/archive', '/things/:id'].toSorted(),
    )
  })

  test('широкая запись раскрыта до ручек, которые она открыла', async () => {
    const { auth } = startServer([portal({ open: ['/admin/:action'] }), admin()])
    const opened = await openPaths(auth)
    expect(opened).toEqual(expect.arrayContaining(['/admin/ban-user', '/admin/list-users']))
  })

  test.each([
    ['опечатка', '/admin/impersonate-usr'],
    ['без слеша', 'admin/impersonate-user'],
    ['ручка плагина, которого нет', '/jwks'],
    ['ручка только для сервера', '/internal'],
    ['метаданные OAuth лежат глубже', '/.well-known/:name'],
    ['документ не под тем адресом', '/.well-known/document'],
  ])('запись, которая ничего не открывает, — ошибка: %s', async (_name, entry) => {
    const { auth } = startServer([quiet({ open: [entry] }), admin(), novelty, rootDocument])
    await expect(openPaths(auth)).rejects.toThrow(entry)
  })

  test('ручка закрыта ещё и в disabledPaths — запись о ней ничего не открывает', async () => {
    const { auth } = startServer([portal({ open: [REVOKE_OTHER_SESSIONS_PATH] })], {
      disabledPaths: [...CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH],
    })
    await expect(openPaths(auth)).rejects.toThrow(REVOKE_OTHER_SESSIONS_PATH)
  })

  test('вход, который не запускается, списка не отдаёт', async () => {
    await expect(openPaths(startServer([admin(), portal()]).auth)).rejects.toThrow('portal() — первым')
  })

  test('без плагина проверять нечего — тоже ошибка', async () => {
    await expect(openPaths(startServer([]).auth)).rejects.toThrow('portal()')
  })
})
