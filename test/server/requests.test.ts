import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { countUnsentResponses, trackRequest, waitForIdleRequests } from '../../src/server/requests.ts'

/* Сервер настоящий, с той же обвязкой, что в `entry.ts`: счётчик Bun забывает запрос, чей клиент ушёл, и подделка это бы спрятала. */

const LONG_MS = 5_000

/* Обрыв доходит до сервера событием сокета, и подписаться на снятие запроса со счёта Bun не на что. */
async function forgotten(running: Bun.Server<undefined>): Promise<void> {
  if (running.pendingRequests === 0) return
  await Bun.sleep(1)
  await forgotten(running)
}

let server: Bun.Server<undefined> | undefined
/* Чужой ответ, которого ждёт обработчик. */
let upstream = Promise.withResolvers<void>()
let entered = Promise.withResolvers<void>()

function serve(handle: () => Response | Promise<Response>): Bun.Server<undefined> {
  const running = Bun.serve({ port: 0, fetch: () => trackRequest(handle) })
  countUnsentResponses(() => running.pendingRequests)
  server = running
  return running
}

beforeEach(() => {
  upstream = Promise.withResolvers()
  entered = Promise.withResolvers()
})

afterEach(async () => {
  upstream.resolve()
  countUnsentResponses(() => 0)
  await server?.stop(true)
  server = undefined
})

const waitUpstream = async (): Promise<Response> => {
  entered.resolve()
  await upstream.promise
  return new Response('готово')
}

describe('waitForIdleRequests', () => {
  test('запросов нет — ждать нечего', async () => {
    expect(await waitForIdleRequests(LONG_MS)).toBe(0)
  })

  test('ждёт обработчик в работе, и клиент получает свой ответ', async () => {
    const response = fetch(serve(waitUpstream).url)
    await entered.promise

    expect(await waitForIdleRequests(0)).toBe(1)
    const idle = waitForIdleRequests(LONG_MS)
    upstream.resolve()

    expect(await (await response).text()).toBe('готово')
    expect(await idle).toBe(0)
  })

  test('клиент оборвал соединение, а обработчик ещё пишет — запрос в работе, хотя Bun его уже забыл', async () => {
    const running = serve(waitUpstream)
    const client = new AbortController()
    const response = fetch(running.url, { signal: client.signal }).catch(() => 'aborted')
    await entered.promise
    client.abort()
    expect(await response).toBe('aborted')
    await forgotten(running)

    expect(await waitForIdleRequests(0)).toBe(1)
    upstream.resolve()
    expect(await waitForIdleRequests(LONG_MS)).toBe(0)
  })

  test('обработчик завершился, а тело ещё уходит — ждёт последнего байта', async () => {
    const { url } = serve(
      () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue('начало ')
              await upstream.promise
              controller.enqueue('и конец')
              controller.close()
            },
          }),
        ),
    )
    const response = await fetch(url)

    expect(await waitForIdleRequests(0)).toBe(1)
    const idle = waitForIdleRequests(LONG_MS)
    upstream.resolve()

    expect(await response.text()).toBe('начало и конец')
    expect(await idle).toBe(0)
  })

  test('упавший обработчик не остаётся в счёте', async () => {
    await expect(
      trackRequest(() => {
        throw new Error('ручка упала')
      }),
    ).rejects.toThrow('ручка упала')

    expect(await waitForIdleRequests(0)).toBe(0)
  })

  test('запросы зависли — после потолка говорит, сколько их осталось', async () => {
    const hanging = [trackRequest(waitUpstream), trackRequest(waitUpstream)]

    expect(await waitForIdleRequests(60)).toBe(2)

    upstream.resolve()
    await Promise.all(hanging)
  })
})
