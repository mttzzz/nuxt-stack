import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { setImmediate } from 'node:timers/promises'

import { ofetch } from 'ofetch'
import { effectScope, type EffectScope, shallowRef } from 'vue'

import { provideAccess, type SessionHandlers, type SessionStore, watchSession } from '../../src/access/client/index.ts'
import { createFailureText, describeFailure } from '../../src/errors/index.ts'
import { type Auth, type AuthServer, signedIn, startAuth } from './helpers/auth-store.ts'

/* The real Better Auth store and the `fetch` wrapper around a controllable server: what the tab learned
   about the session and whether the response reached the caller intact. */

const { fetch: nativeFetch } = globalThis
const unavailable = mock<SessionHandlers['unavailable']>()
const ended = mock()
const network = mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
let auth: Auth
/* As in the Nuxt plugin: the watcher lives in an effect scope, and a past test does not disturb the next. */
let scope: EffectScope

const refusal = (statusCode: number, code: string) =>
  Response.json({ statusCode, message: 'отказ', data: { code } }, { status: statusCode })
const UNAVAILABLE = () => refusal(503, 'SESSION_UNAVAILABLE')
const UNAUTHORIZED = () => refusal(401, 'UNAUTHORIZED')

/* The notification waits to see whether the project itself will name the refusal. */
const saidOrNot = () => Bun.sleep(400)

async function start(session: AuthServer['session'], answer: () => Response): Promise<void> {
  auth = startAuth(session)
  provideAccess({ session: auth.session, abilities: {} })
  network.mockImplementation(() => Promise.resolve(answer()))
  globalThis.fetch = Object.assign(network, { preconnect: nativeFetch.preconnect })
  scope.run(() => {
    watchSession({ unavailable, ended })
  })
  /* First read: the tab is open. */
  await auth.session.value.refetch()
}

beforeEach(() => {
  scope = effectScope()
  for (const fn of [unavailable, ended, network]) fn.mockReset()
})
afterEach(() => {
  scope.stop()
})
afterAll(() => {
  globalThis.fetch = nativeFetch
})

describe('503', () => {
  test('нашего приложения о сессии — unavailable("session"); тело ответа цело', async () => {
    await start(signedIn(), UNAVAILABLE)
    const response = await fetch('/api/orders', { method: 'PATCH' })

    await saidOrNot()
    expect(unavailable.mock.calls).toEqual([['session']])
    expect(await response.json()).toMatchObject({ data: { code: 'SESSION_UNAVAILABLE' } })
    expect(network).toHaveBeenCalledWith('/api/orders', { method: 'PATCH' })
    expect(ended).not.toHaveBeenCalled()
  })

  test.each([
    ['текст', () => new Response('no healthy upstream', { status: 503 })],
    ['HTML', () => new Response('<html></html>', { status: 503, headers: { 'content-type': 'text/html' } })],
    ['без тела', () => new Response(null, { status: 503 })],
    ['чужой JSON', () => Response.json({ error: 'overloaded' }, { status: 503 })],
  ])('шлюза (%s) — unavailable("gateway")', async (_name, answer) => {
    await start(signedIn(), answer)
    expect((await fetch('/api/orders', { method: 'POST' })).status).toBe(503)
    await saidOrNot()
    expect(unavailable.mock.calls).toEqual([['gateway']])
  })

  /* The project's words are more precise: «неизвестно, выполнилось ли действие».
     Two notifications for one click would contradict each other. */
  test.each([
    ['сам отказ', (error: unknown) => error],
    ['его разбор', describeFailure],
    ['ошибку проекта с этой причиной', (error: unknown) => new Error('Не сохранилось', { cause: error })],
  ])('проект уже назвал %s словами — второй раз не говорим', async (_name, wrap) => {
    await start(signedIn(), () => new Response('no healthy upstream', { status: 503 }))
    const failureText = createFailureText()
    const words = await ofetch('/api/orders', { method: 'POST', baseURL: 'https://app.example.com' }).catch(
      (error: unknown) => failureText(wrap(error), { fallback: 'Не удалось сохранить' }),
    )
    expect(words).toBeString()
    await saidOrNot()
    expect(unavailable).not.toHaveBeenCalled()
  })

  test('словами назван другой отказ — об этом сказать некому, говорим', async () => {
    await start(signedIn(), () => new Response('no healthy upstream', { status: 503 }))
    createFailureText()(new Error('другое'), { fallback: 'Не удалось сохранить' })
    await fetch('/api/orders', { method: 'POST' })
    await saidOrNot()
    expect(unavailable).toHaveBeenCalledTimes(1)
  })

  test('записи, ушедшие вместе, — одно действие: говорим один раз, а о следующем — снова', async () => {
    await start(signedIn(), UNAVAILABLE)
    const save = () => Promise.all(['/api/a', '/api/b', '/api/c'].map((path) => fetch(path, { method: 'PUT' })))
    await save()
    await saidOrNot()
    expect(unavailable).toHaveBeenCalledTimes(1)
    await save()
    await saidOrNot()
    expect(unavailable).toHaveBeenCalledTimes(2)
  })

  test.each(['первой', 'последней'])('назван отказ одной из них, %s — об остальных молчим', async (place) => {
    await start(signedIn(), () => new Response('no healthy upstream', { status: 503 }))
    const failureText = createFailureText()
    const named = () =>
      ofetch('/api/a', { method: 'PUT', baseURL: 'https://app.example.com' }).catch((error: unknown) =>
        failureText(error, { fallback: 'Не удалось сохранить' }),
      )
    const unnamed = () => fetch('/api/b', { method: 'PUT' })
    await Promise.all((place === 'первой' ? [named, unnamed] : [unnamed, named]).map((save) => save()))
    await saidOrNot()
    expect(unavailable).not.toHaveBeenCalled()
  })

  /* The banner re-reads on its own: a notification would pop up on every one of its attempts. */
  test.each([
    ['приложения', UNAVAILABLE],
    ['шлюза', () => new Response('no healthy upstream', { status: 503 })],
  ])('%s на чтение — молчим: о нём говорит экран', async (_name, answer) => {
    await start(signedIn(), answer)
    await fetch('/api/orders')
    await fetch('/api/orders', { method: 'head' })
    await fetch(new Request('https://app.example.com/api/orders'))
    await saidOrNot()
    expect(unavailable).not.toHaveBeenCalled()
  })

  test('нашего приложения о другом — дело вызвавшего кода', async () => {
    await start(signedIn(), () => refusal(503, 'QUEUE_DOWN'))
    await fetch('/api/orders', { method: 'POST' })
    await saidOrNot()
    expect(unavailable).not.toHaveBeenCalled()
  })
})

test.each<[string, RequestInfo | URL, boolean]>([
  ['путь', '/api/orders', true],
  ['путь от адреса страницы', 'api/orders', true],
  ['свой origin целиком', 'https://app.example.com/api/orders', true],
  ['URL', new URL('https://app.example.com/api/orders'), true],
  ['Request', new Request('https://app.example.com/api/orders'), true],
  ['начинается как auth, но это не он', '/api/authors', true],
  ['ручки Better Auth', '/api/auth/get-session', false],
  ['не API', '/health', false],
  ['чужой origin', 'https://api.example.com/api/orders', false],
  ['чужой origin, Request', new Request('https://api.example.com/api/orders'), false],
])('чей ответ: %s', async (_name, input, ours) => {
  await start(signedIn(), UNAVAILABLE)
  await fetch(input, { method: 'POST' })
  await saidOrNot()
  expect(unavailable).toHaveBeenCalledTimes(ours ? 1 : 0)
})

test('ответ пришёл с другого адреса, после перенаправления, — он не наш', async () => {
  await start(signedIn(), () =>
    Object.defineProperty(new Response('SlowDown', { status: 503 }), 'url', { value: 'https://cdn.example.com/a.pdf' }),
  )
  await fetch('/api/files/1', { method: 'POST' })
  await saidOrNot()
  expect(unavailable).not.toHaveBeenCalled()
})

describe('401 нашего API', () => {
  test('сессии больше нет — ended раньше ответа; на пачку отказов одно чтение и один вызов', async () => {
    await start(signedIn(), UNAUTHORIZED)
    const { reads } = auth.server
    auth.server.session = null
    const order: string[] = []
    ended.mockImplementation(() => order.push('ended'))
    await Promise.all(['/api/a', '/api/b', '/api/c'].map((path) => fetch(path).then(() => order.push('ответ'))))
    await fetch('/api/d')

    expect(order).toEqual(['ended', 'ответ', 'ответ', 'ответ'])
    /* The store is already empty: the sign-in page, seeing the former user in it, would send them back to the home page, into a new 401. */
    expect(auth.session.value.data).toBeNull()
    expect(auth.server.reads - reads).toBe(1)
  })

  test('новый отказ не отменяет идущее чтение: под потоком отказов ответа не было бы никогда', async () => {
    await start(signedIn(), UNAUTHORIZED)
    const { reads } = auth.server
    auth.server.session = null
    const { reached, release } = auth.server.hold()
    const first = fetch('/api/a')
    await reached
    const second = fetch('/api/b')
    /* One turn of the event loop: the second refusal has already been processed. */
    await setImmediate()
    release()
    await Promise.all([first, second])

    expect(auth.server.reads - reads).toBe(1)
    expect(ended).toHaveBeenCalledTimes(1)
  })

  test('сессия жива (отказ опоздал) — ничего', async () => {
    await start(signedIn(), UNAUTHORIZED)
    await fetch('/api/orders')
    expect([unavailable, ended].map((fn) => fn.mock.calls)).toEqual([[], []])
  })

  test('перечитать не удалось — unavailable("session"): человек, возможно, вошёл', async () => {
    await start(signedIn(), UNAUTHORIZED)
    auth.server.session = 503
    await fetch('/api/orders')
    await saidOrNot()
    expect(unavailable.mock.calls).toEqual([['session']])
    expect(ended).not.toHaveBeenCalled()

    auth.server.session = null
    await fetch('/api/orders')
    expect(ended).toHaveBeenCalledTimes(1)
  })

  test('то же, но проект назвал сам отказ — молчим', async () => {
    await start(signedIn(), UNAUTHORIZED)
    auth.server.session = 503
    const words = await ofetch('/api/orders', { method: 'POST', baseURL: 'https://app.example.com' }).catch(
      (error: unknown) => createFailureText()(error, { fallback: 'Не удалось сохранить' }),
    )
    expect(words).toBeString()
    await saidOrNot()
    expect(unavailable).not.toHaveBeenCalled()
  })

  test('перечитывание перебили другим — ждём ответа второго', async () => {
    await start(signedIn(), UNAUTHORIZED)
    const first = auth.server.hold()
    const response = fetch('/api/orders')
    await first.reached
    auth.server.session = 503
    const second = auth.server.hold()
    void auth.session.value.refetch()
    await second.reached
    second.release()
    await response
    await saidOrNot()
    expect(unavailable.mock.calls).toEqual([['session']])
  })

  test('гость на открытой странице: терять нечего — ни ended, ни лишнего чтения на каждый отказ', async () => {
    await start(null, UNAUTHORIZED)
    const { reads } = auth.server
    await fetch('/api/orders')
    await fetch('/api/orders')
    expect([unavailable, ended].map((fn) => fn.mock.calls)).toEqual([[], []])
    expect(auth.server.reads).toBe(reads)
  })

  test('без нашего кода — не о сессии', async () => {
    await start(signedIn(), () => Response.json({ statusCode: 401, message: 'bad signature' }, { status: 401 }))
    auth.server.session = null
    await fetch('/api/orders')
    expect(ended).not.toHaveBeenCalled()
  })
})

describe('сессию перечитал сам Better Auth: выход в соседней вкладке, возврат во вкладку после сна', () => {
  test.each<[string, AuthServer['session']]>([
    ['сессии нет', null],
    ['401', 401],
    ['пользователь удалён, id нет', { session: { token: 't1' }, user: { permissions: [] } }],
  ])('был вошедшим, а теперь %s — ended, один раз', async (_name, session) => {
    await start(signedIn(), UNAUTHORIZED)
    auth.server.session = session
    await auth.session.value.refetch()
    await auth.session.value.refetch()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(unavailable).not.toHaveBeenCalled()
  })

  test('прочитать не удалось — не потеря, сколько бы раз подряд', async () => {
    await start(signedIn(), UNAUTHORIZED)
    auth.server.session = 503
    await auth.session.value.refetch()
    await auth.session.value.refetch()
    expect(ended).not.toHaveBeenCalled()
  })

  test('вошёл снова без перезагрузки и потерял опять — ended ещё раз', async () => {
    await start(signedIn(), UNAUTHORIZED)
    auth.server.session = null
    await fetch('/api/orders')
    auth.server.session = signedIn()
    await auth.session.value.refetch()
    expect(ended).toHaveBeenCalledTimes(1)

    auth.server.session = null
    await fetch('/api/orders')
    expect(ended).toHaveBeenCalledTimes(2)
  })

  test('вошли другим пользователем — сессия есть, терять нечего', async () => {
    await start(signedIn(), UNAUTHORIZED)
    auth.server.session = signedIn({ id: 'u2' })
    await auth.session.value.refetch()
    expect(auth.session.value).toMatchObject({ data: { user: { id: 'u2' } } })
    expect(ended).not.toHaveBeenCalled()
  })

  test('выход в этой вкладке — тоже ended: отличает его проект', async () => {
    await start(signedIn(), UNAUTHORIZED)
    await auth.signOut()
    await auth.session.value.refetch()
    expect(ended).toHaveBeenCalledTimes(1)
  })
})

const storeWith = (fields: Partial<SessionStore>): SessionStore => ({
  data: null,
  error: null,
  isPending: false,
  isRefetching: false,
  refetch: () => Promise.resolve(),
  ...fields,
})

test('ожидание и сбой — не ответ, даже если стор при них пуст', () => {
  /* Current Better Auth keeps the previous data alongside them. A version that nulls it
     must not throw everyone out of the app in one go. */
  const session = shallowRef(storeWith({ data: signedIn() }))
  provideAccess({ session, abilities: {} })
  scope.run(() => {
    watchSession({ unavailable, ended })
  })

  for (const silent of [{ isPending: true }, { error: { status: 503 } }, { error: new TypeError('Failed to fetch') }]) {
    session.value = storeWith(silent)
    expect(ended).not.toHaveBeenCalled()
  }
  session.value = storeWith({})
  expect(ended).toHaveBeenCalledTimes(1)
})

test('остальное проходит насквозь: успех, обрыв сети и свойства самого fetch', async () => {
  await start(signedIn(), () => Response.json({ ok: true }))
  expect(await (await fetch('/api/orders')).json()).toEqual({ ok: true })
  expect(fetch.preconnect).toBe(nativeFetch.preconnect)

  network.mockRejectedValue(new TypeError('Failed to fetch'))
  await expect(fetch('/api/orders')).rejects.toThrow('Failed to fetch')
})
