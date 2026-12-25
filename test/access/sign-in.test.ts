import { afterEach, describe, expect, mock, test } from 'bun:test'
import { setTimeout as delay } from 'node:timers/promises'

import { effectScope, type EffectScope, ref } from 'vue'

import { dropPendingFile, openPendingFile } from '../../src/access/client/file-return.ts'
import {
  provideAccess,
  returnPath,
  signInRedirect,
  type SignInTarget,
  useSignInReturn,
} from '../../src/access/client/index.ts'
import { pageAfterSignIn } from '../../src/access/client/sign-in.ts'
import { type Auth, type AuthServer, signedIn, startAuth } from './helpers/auth-store.ts'

/* The real Better Auth store. The same sign-in in a browser, with a router and a neighboring tab, is in app.test.ts. */

const DELETED = { session: { token: 't1' }, user: { permissions: [] } }

function start(session: AuthServer['session']): Auth {
  const auth = startAuth(session)
  provideAccess({ session: auth.session, abilities: {} })
  return auth
}

function routeOf(fullPath: string, meta: { access?: 'public' } = {}) {
  const { pathname, searchParams } = new URL(fullPath, 'https://app.example.com')
  return { path: pathname, fullPath, query: Object.fromEntries(searchParams), meta }
}

/** Where the package itself sent the tab, bypassing the router. */
function watchAssign() {
  const assign = mock((_url: string) => {})
  Object.assign(globalThis.location, { assign })
  return () => assign.mock.calls.map(([url]) => url)
}

/** Return to the tab: Better Auth re-reads the session. */
async function readAgain({ server, session }: Auth, answer: AuthServer['session']): Promise<void> {
  server.session = answer
  await session.value.refetch()
  await delay(0)
}

test.each([
  ['/orders/1?tab=chat#last', '/orders/1?tab=chat#last'],
  ['/auth/signin-help', '/auth/signin-help'],
  ['/api/files/1', '/api/files/1'],
  [undefined, '/'],
  [['/orders', '/users'], '/'],
  ['', '/'],
  ['orders', '/'],
  ['https://evil.example', '/'],
  ['//evil.example', '/'],
  [String.raw`/\evil.example`, '/'],
  ['/\t/evil.example', '/'],
  ['/\n/evil.example', '/'],
  ['/auth/signin', '/'],
  ['/auth/signin/', '/'],
  ['/Auth/SignIn?redirect=/auth/signin', '/'],
  ['/auth/signin#\n', '/'],
])('адрес возврата %j → %s', (value, expected) => {
  expect(returnPath(value)).toBe(expected)
})

test.each([
  ['/auth/signin', '/'],
  ['/auth/signin?redirect=/orders?tab=chat', '/orders?tab=chat'],
  ['/auth/signin?redirect=//example.org', '/'],
  /* The browser downloads the file itself, and the person stays on the home page. */
  ['/auth/signin?redirect=/api/files/1', '/'],
  /* From here on the server directs the user: there is no page of our own after sign-in. */
  ['/auth/signin?redirect=/orders&sig=abc', undefined],
])('страница после входа с %s — %s', (address, page) => {
  expect(pageAfterSignIn(routeOf(address).query)).toBe(page)
})

describe('middleware', () => {
  test.each([
    ['сессии нет', null],
    ['пользователя удалили, а сессия есть', DELETED],
  ])('%s: на вход с адресом возврата, а оттуда уже никуда', async (_name, session) => {
    start(session)
    const redirect = '/orders/1?tab=chat#last'
    expect(await signInRedirect(routeOf(redirect))).toEqual([{ path: '/auth/signin', query: { redirect } }])
    expect(await signInRedirect(routeOf('/'))).toEqual(['/auth/signin'])
    expect(await signInRedirect(routeOf(`/auth/signin?redirect=${redirect}`))).toBeUndefined()
    /* Even if someone forgot to declare it open to everyone, there is still no loop. */
    expect(await signInRedirect(routeOf('/auth/signin/'), { required: true })).toBeUndefined()
  })

  test('вошёл: страницы открыты, а со страницы входа — туда, куда шёл', async () => {
    start(signedIn())
    const options = { replace: true }
    expect(await signInRedirect(routeOf('/orders'))).toBeUndefined()
    expect(await signInRedirect(routeOf('/auth/signin'))).toEqual(['/', options])
    expect(await signInRedirect(routeOf('/auth/signin?redirect=/orders'))).toEqual(['/orders', options])
    expect(await signInRedirect(routeOf('/auth/signin?redirect=/orders&sig=s1'))).toBeUndefined()
  })
})

describe('открытая страница', () => {
  test("`access: 'public'` — открыта гостю и сессии не ждёт; без него, в том числе по неизвестному адресу, — на вход", async () => {
    const auth = start(null)
    auth.server.hold()
    expect(await signInRedirect(routeOf('/invite/1', { access: 'public' }))).toBeUndefined()

    start(null)
    expect(await signInRedirect(routeOf('/nowhere'))).toEqual([
      { path: '/auth/signin', query: { redirect: '/nowhere' } },
    ])
  })

  test('`required` говорит сам и главнее `access`', async () => {
    start(null)
    expect(await signInRedirect(routeOf('/orders'), { required: false })).toBeUndefined()
    expect(await signInRedirect(routeOf('/orders', { access: 'public' }), { required: true })).toEqual([
      { path: '/auth/signin', query: { redirect: '/orders' } },
    ])
  })
})

describe('страница входа', () => {
  let scope: EffectScope | undefined
  afterEach(() => scope?.stop())

  function open(fullPath: string) {
    const navigate = mock()
    const busy = ref(false)
    scope = effectScope()
    const leave = scope.run(() => useSignInReturn({ route: routeOf(fullPath), navigate, busy }))!
    const visited = () => navigate.mock.calls.map(([to]) => to)
    return { leave, busy, visited }
  }

  test('вошёл в соседней вкладке — уводит, и один раз', async () => {
    const auth = start(null)
    const { visited } = open('/auth/signin?redirect=/orders')
    await readAgain(auth, null)
    await readAgain(auth, DELETED)
    expect(visited()).toEqual([])

    await readAgain(auth, signedIn())
    await readAgain(auth, signedIn({ permissions: [] }))
    expect(visited()).toEqual(['/orders'])
  })

  test('вошёл, пока грузился чанк страницы, — уводит сразу', async () => {
    const auth = start(signedIn())
    await readAgain(auth, signedIn())
    expect(open('/auth/signin?redirect=/orders').visited()).toEqual(['/orders'])
  })

  test('свой вход уводит сам: второго перехода нет ни до него, ни когда форма освободилась', async () => {
    const auth = start(null)
    const { leave, busy, visited } = open('/auth/signin?redirect=/orders')
    await readAgain(auth, null)
    busy.value = true
    await readAgain(auth, signedIn())
    expect(visited()).toEqual([])

    await leave()
    busy.value = false
    await delay(0)
    expect(visited()).toEqual(['/orders'])
  })

  test('код не подошёл, а в соседней вкладке уже вошли — уводит, когда форма освободилась', async () => {
    const auth = start(null)
    const { busy, visited } = open('/auth/signin?redirect=/orders')
    busy.value = true
    await readAgain(auth, signedIn())
    busy.value = false
    await delay(0)
    expect(visited()).toEqual(['/orders'])
  })

  test('шаг подключения по OAuth: дальше ведёт сервер', async () => {
    const auth = start(null)
    const { leave, visited } = open('/auth/signin?client_id=c1&sig=s1')
    await readAgain(auth, signedIn())
    await leave()
    expect(visited()).toEqual([])
  })

  test('возврат на ручку `/api/…`: приложение идёт на главную, а браузер открывает адрес, когда её покажут, и один раз', async () => {
    const assigned = watchAssign()
    start(signedIn())
    const signIn = routeOf('/auth/signin?redirect=/api/export?year=2026')
    const home: SignInTarget = ['/', { replace: true }]
    expect(await signInRedirect(signIn)).toEqual(home)
    expect(assigned()).toEqual([])
    openPendingFile()
    openPendingFile()
    expect(assigned()).toEqual(['/api/export?year=2026'])

    const auth = start(null)
    const { visited } = open(signIn.fullPath)
    await readAgain(auth, signedIn())
    expect(visited()).toEqual(['/'])
    dropPendingFile()
    openPendingFile()
    expect(assigned()).toEqual(['/api/export?year=2026'])
  })

  /* Projects' unit tests call their middleware in bare `bun test`, where there is no `location`. */
  test('без `location` middleware не падает', async () => {
    start(signedIn())
    const { location } = globalThis
    Reflect.deleteProperty(globalThis, 'location')
    try {
      expect(await signInRedirect(routeOf('/auth/signin?redirect=/api/export'))).toEqual(['/', { replace: true }])
    } finally {
      Object.assign(globalThis, { location })
      dropPendingFile()
    }
  })
})
