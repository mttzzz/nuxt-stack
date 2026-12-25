import { describe, expect, test } from 'bun:test'

import { H3 } from 'nitro/h3'

import { defineReadiness, type StartupBarrier } from '../../src/server/readiness.ts'

/* The built server checks the `shutting_down` response (build.test.ts): there is one shutdown flag per process. */

function probe(barriers: Record<string, StartupBarrier>): () => Promise<{ status: number; body: unknown }> {
  const app = new H3().get('/', defineReadiness(barriers))
  return async () => {
    const response = await app.request('/')
    return { status: response.status, body: await response.json() }
  }
}

describe('defineReadiness', () => {
  test('под готов, когда пройдены все барьеры; пройденный больше не спрашивают, даже если зависимость легла', async () => {
    let databaseIsUp = false
    let asked = 0
    let busStarted = false
    const ask = probe({
      db: async () => {
        asked += 1
        if (!databaseIsUp) throw new Error('connect ECONNREFUSED 192.0.2.1:5432')
      },
      jobs: () => busStarted,
    })

    expect(await ask()).toEqual({
      status: 503,
      body: { status: 'starting', startup: { db: 'pending', jobs: 'pending' } },
    })
    databaseIsUp = true
    expect(await ask()).toEqual({
      status: 503,
      body: { status: 'starting', startup: { db: 'passed', jobs: 'pending' } },
    })
    databaseIsUp = false
    busStarted = true
    expect(await ask()).toEqual({ status: 200, body: { status: 'ready', startup: { db: 'passed', jobs: 'passed' } } })
    busStarted = false
    expect((await ask()).status).toBe(200)
    expect(asked).toBe(2)
  })

  test('барьер, выключенный в этом режиме, готовности не мешает', async () => {
    expect(await probe({ jobs: () => 'off' })()).toEqual({
      status: 200,
      body: { status: 'ready', startup: { jobs: 'off' } },
    })
  })

  test('обещание с ответом «нет» — ещё не пройден', async () => {
    expect((await probe({ jobs: () => Promise.resolve(false) })()).status).toBe(503)
  })

  test('зависшая база не держит пробу дольше секунды, а запоздавший ответ не снимает барьер, пройденный следующей', async () => {
    const never = Promise.withResolvers<void>().promise
    const answers = [never, Promise.resolve()]
    const ask = probe({ db: () => answers.shift() ?? never })
    const startedAt = performance.now()

    const alone = probe({ db: () => never })()
    const late = ask()
    expect((await ask()).status).toBe(200)
    expect((await alone).status).toBe(503)
    await late

    expect(performance.now() - startedAt).toBeLessThan(2_000)
    expect((await ask()).status).toBe(200)
  })
})
