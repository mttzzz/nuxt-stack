import { afterEach, beforeEach, expect, test, vi } from 'bun:test'

import { provideAccess, waitForSession } from '../../src/access/client/index.ts'
import { type AuthServer, signedIn, startAuth } from './helpers/auth-store.ts'

/* Waiting for the session on the real Better Auth store: its states "no response yet" and "response is
   stale" are the whole reason the wait is needed. */

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function start(session: AuthServer['session']) {
  const auth = startAuth(session)
  provideAccess({ session: auth.session, abilities: {} })
  return auth
}

/** The answer of `waitForSession` and how long it was awaited. */
async function answerOf(required: boolean): Promise<{ answer: unknown; waitedMs: number }> {
  const startedAt = Date.now()
  const settled: { answer: unknown; waitedMs: number }[] = []
  const settle = (answer: unknown): void => {
    settled.push({ answer, waitedMs: Date.now() - startedAt })
  }
  waitForSession({ required }).then(settle, settle)
  while (Date.now() - startedAt < 200_000) {
    await vi.advanceTimersByTimeAsync(5)
    if (settled[0] !== undefined) return settled[0]
  }
  throw new Error('waitForSession не ответил за 200 секунд')
}

/** From this request on the server is silent on every one. */
async function silence(server: AuthServer): Promise<void> {
  await server.hold().reached
  void silence(server)
}

test.each([
  ['вошёл', signedIn(), true],
  ['сессии нет', null, false],
  ['сессию отозвали: 401', 401, false],
  ['пользователь удалён: сессия есть, а id нет', { session: { token: 't1' }, user: { permissions: [] } }, false],
])('первый ответ сервера: %s', async (_name, session, expected) => {
  start(session)
  expect((await answerOf(true)).answer).toBe(expected)
  start(session)
  expect((await answerOf(false)).answer).toBe(expected)
})

test('чтение перебили другим — это «ответа ещё нет», а не «не вошёл»', async () => {
  const { server, session } = start(signedIn())
  const { reached } = server.hold()
  const superseded = session.value.refetch()
  await reached
  const { release } = server.hold()
  void session.value.refetch()
  await superseded
  expect(session.value).toMatchObject({ data: null, error: null, isPending: true })

  setTimeout(release, 3_000)
  expect(await answerOf(true)).toMatchObject({ answer: true, waitedMs: 3_000 })
})

test('сервис лежит: страница со входом ждёт, перечитывая раз в 5 секунд, и открывается, когда он вернулся', async () => {
  const { server } = start(503)
  setTimeout(() => {
    server.session = signedIn()
  }, 32_000)

  const { answer, waitedMs } = await answerOf(true)
  expect(answer).toBe(true)
  expect(waitedMs).toBeWithin(35_000, 35_100)
  expect(server.reads).toBe(8)
})

test('сервис лежит дольше двух минут — страница ошибки 503, а не вход', async () => {
  start(503)
  const { answer, waitedMs } = await answerOf(true)
  expect(answer).toMatchObject({ statusCode: 503, fatal: true, message: expect.stringContaining('недоступен') })
  expect(waitedMs).toBeWithin(120_000, 125_100)
})

test.each<[string, AuthServer['session'], (server: AuthServer) => void]>([
  ['с первого чтения', signedIn(), (server) => void silence(server)],
  ['после сбоя', 503, (server) => void setTimeout(() => void silence(server), 1_000)],
])(
  'сервер принимает запросы и молчит, %s — через две минуты страница ошибки 503',
  async (_name, session, fallSilent) => {
    const { server } = start(session)
    fallSilent(server)
    const { answer, waitedMs } = await answerOf(true)
    expect(answer).toMatchObject({ statusCode: 503, fatal: true, message: expect.stringContaining('недоступен') })
    expect(waitedMs).toBeWithin(120_000, 120_010)
    const { reads } = server
    await vi.advanceTimersByTimeAsync(600_000)
    expect(server.reads, 'ответа уже никто не ждёт').toBe(reads)
  },
)

test('соединение умерло, а сервер жив — через 30 секунд спрашиваем заново', async () => {
  const { server } = start(signedIn())
  server.hold()
  const { answer, waitedMs } = await answerOf(true)
  expect(answer).toBe(true)
  expect(waitedMs).toBeWithin(30_000, 30_100)
  expect(server.reads).toBe(2)
})

test('медленный ответ не сбиваем: второй срок вдвое длиннее первого', async () => {
  const { server } = start(signedIn())
  server.hold()
  /* The second request is sent at the 30th second and responds after 50. */
  setTimeout(() => {
    const { release } = server.hold()
    setTimeout(release, 50_000 + 1)
  }, 29_999)
  const { answer, waitedMs } = await answerOf(true)
  expect(answer).toBe(true)
  expect(waitedMs).toBeWithin(80_000, 80_100)
  expect(server.reads).toBe(2)
})

test('открытая всем страница не ждёт молчащий сервер вечно: через две минуты открывается', async () => {
  void silence(start(null).server)
  const { answer, waitedMs } = await answerOf(false)
  expect(answer).toBe(false)
  expect(waitedMs).toBeWithin(120_000, 120_010)
})

test('пока ждёт хоть один, сторож загрузки об этом знает: ответ открытой странице чужого ожидания не снимает', async () => {
  const load = { waiting: 0 }
  Object.assign(globalThis, { __sdg: load })
  try {
    const { server } = start(503)
    const protectedPage = waitForSession({ required: true })
    expect(await answerOf(false)).toMatchObject({ answer: false })
    expect(load.waiting).toBe(1)

    server.session = signedIn()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await protectedPage).toBe(true)
    expect(load.waiting).toBe(0)
  } finally {
    Reflect.deleteProperty(globalThis, '__sdg')
  }
})

test('перечитать не удалось, но сессия известна — вкладка работает дальше, без ожидания', async () => {
  const { server, session } = start(signedIn())
  await answerOf(true)
  server.session = 503
  await session.value.refetch()
  expect(await answerOf(true)).toEqual({ answer: true, waitedMs: 0 })
})

test('открытой странице сбой чтения не мешает: она открывается сразу', async () => {
  start(503)
  expect(await answerOf(false)).toEqual({ answer: false, waitedMs: 0 })
})

test('сразу после выхода стор ещё держит прежнего пользователя — страница входа ему не верит', async () => {
  const { session, signOut } = start(signedIn())
  await answerOf(true)
  await signOut()
  expect(session.value).toMatchObject({ data: { user: { id: 'u1' } }, isRefetching: false })
  expect((await answerOf(false)).answer).toBe(false)
})

test('после выхода сессию перечитывают долго — страница входа дожидается ответа', async () => {
  const { server, session, signOut } = start(signedIn())
  await answerOf(true)
  await signOut()
  const { release } = server.hold()
  await vi.advanceTimersByTimeAsync(11)
  expect(session.value).toMatchObject({ data: { user: { id: 'u1' } }, isRefetching: true })
  setTimeout(release, 4_000)
  expect(await answerOf(false)).toMatchObject({ answer: false, waitedMs: 4_000 })
})

test('после выхода сессию не перечитать — страница входа всё равно не верит прежнему пользователю', async () => {
  /* If the page believed the previous user, it would redirect to the home page, which would get a 401 and
     send the user back: a loop. */
  const { server, session, signOut } = start(signedIn())
  await answerOf(true)
  await signOut()
  server.session = 503
  expect((await answerOf(false)).answer).toBe(false)
  expect(session.value).toMatchObject({ data: { user: { id: 'u1' } }, error: { status: 503 } })
})

test('сразу после входа стор ещё пуст — страница за входом не отправляет обратно', async () => {
  const { session, signIn } = start(null)
  await answerOf(false)
  await signIn()
  expect(session.value).toMatchObject({ data: null, isPending: false })
  expect((await answerOf(true)).answer).toBe(true)
})
