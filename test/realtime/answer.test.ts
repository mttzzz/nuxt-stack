import { beforeEach, describe, expect, spyOn, test } from 'bun:test'

import type { Query } from '@tanstack/vue-query'
import { H3, type H3Event } from 'nitro/h3'

import { defineAuthenticatedEventHandler, defineSessionPlugin } from '../../src/access/server/index.ts'
import { createKept } from '../../src/realtime/client/kept.ts'
import type { Difference } from '../../src/realtime/difference.ts'
import { STATE_HEADER } from '../../src/realtime/protocol.ts'

/* Both halves: the wrapper of `/access` on a real h3 app, and what the tab does with its answers. */

defineSessionPlugin({
  read: async () => ({
    headers: new Headers([['set-cookie', 'session=renewed']]),
    response: { user: { id: 'u1', name: 'Имя', permissions: [] }, session: { id: 's1', token: 't1' } },
  }),
})()

let run = 0
/** Long enough to be remembered, and of this test alone: the memory of the pod is one for the file. */
const answer = (rev = 0, n = 20) => ({
  run,
  rows: Array.from({ length: n }, (_, id) => ({
    id,
    title: `Заявка ${String(id)}`,
    note: 'x'.repeat(50),
    rev: id === 3 ? rev : 0,
  })),
})
beforeEach(() => {
  run += 1
})

const url = 'http://localhost/api/x'
/** A tab with one query on a pod that answers with what `make` gives. */
function open(make: (event: H3Event) => unknown) {
  const app = new H3({ silent: true }).all('/api/x', defineAuthenticatedEventHandler(make))
  const kept = createKept()
  const query = {} as Query
  const ways: (string | null)[] = []
  const bodies: string[] = []
  let last!: Response
  async function send(state?: string): Promise<Response> {
    last = await app.request('/api/x', { headers: state === undefined ? {} : { [STATE_HEADER]: state } })
    ways.push(last.headers.get(STATE_HEADER)?.split(' ')[0] ?? null)
    bodies.push(await last.clone().text())
    return last
  }
  return {
    kept,
    query,
    ways,
    bodies,
    last: () => last,
    async read() {
      const response = await kept.read(query, url, send)
      const text = await response.text()
      await Bun.sleep(1)
      return { response, text }
    },
  }
}

describe('a read that names its state', () => {
  test('the whole, the same, a difference: the query sees the whole each time', async () => {
    let now = answer()
    const tab = open(() => now)
    const seen = [await tab.read(), await tab.read()]
    now = answer(1)
    seen.push(await tab.read(), await tab.read())
    now = answer(2)
    seen.push(await tab.read())
    expect(tab.ways).toEqual(['whole', 'same', 'difference', 'same', 'difference'])
    expect(seen.map(({ text }) => text)).toEqual([0, 0, 1, 1, 2].map((rev) => JSON.stringify(answer(rev))))
    expect(seen.map(({ response }) => response.status)).toEqual([200, 200, 200, 200, 200])
    for (const { response } of seen) expect(response.headers.get('content-type')).toStartWith('application/json')
    expect(tab.bodies[1]).toBe('')
    expect(tab.bodies[2]!.length).toBeLessThan(250)
  })

  test('neither a difference nor «the same» may be kept by the browser; what the wrapper has set stays', async () => {
    let now = answer()
    const tab = open((event) => {
      event.res.headers.set('cache-control', 'private, max-age=60')
      event.res.headers.set('x-own', '1')
      return now
    })
    const headers = async () => {
      await tab.read()
      const { status, headers: sent } = tab.last()
      return [
        status,
        sent.get('cache-control'),
        sent.get('x-own'),
        sent.get('server-timing')?.slice(0, 7),
        sent.getSetCookie().length,
      ]
    }
    expect(await headers()).toEqual([200, 'private, max-age=60', '1', 'run;dur', 1])
    expect(await headers()).toEqual([204, 'no-store', '1', 'run;dur', 1])
    now = answer(1)
    expect(await headers()).toEqual([200, 'no-store', '1', 'run;dur', 1])
  })

  test('a state the pod does not know is answered with the whole', async () => {
    /* As from another pod. */
    const app = new H3({ silent: true }).all(
      '/api/x',
      defineAuthenticatedEventHandler(() => answer(5)),
    )
    const response = await app.request('/api/x', { headers: { [STATE_HEADER]: 'unknown' } })
    expect(response.headers.get(STATE_HEADER)).toStartWith('whole ')
    expect(await response.text()).toBe(JSON.stringify(answer(5)))
  })

  test('a long list of `/tables` is read in portions, and each of them names its state', async () => {
    const tab = open(() => answer())
    const portions = Array.from({ length: 6 }, (_, at) => `${url}?cursor=${String(at)}`)
    const states: (string | undefined)[] = []
    for (const portion of [...portions, ...portions]) {
      await tab.kept.read(tab.query, portion, async (state) => {
        states.push(state)
        const app = new H3({ silent: true }).all(
          '/api/x',
          defineAuthenticatedEventHandler(() => answer()),
        )
        return app.request('/api/x', { headers: { [STATE_HEADER]: state ?? '' } })
      })
      await Bun.sleep(1)
    }
    expect(states.slice(6)).not.toContain('none')
  })

  test('a difference that does not lead to the named state: the whole is read, and this address asks no more', async () => {
    let now = answer()
    const tab = open(() => now)
    await tab.read()
    let isSpoiled = true
    now = answer(1)
    const app = new H3({ silent: true }).all(
      '/api/x',
      defineAuthenticatedEventHandler(() => now),
    )
    const states: (string | undefined)[] = []
    const send = async (state?: string): Promise<Response> => {
      states.push(state)
      const response = await app.request('/api/x', { headers: state === undefined ? {} : { [STATE_HEADER]: state } })
      if (state === undefined || !isSpoiled) return response
      const body = (await response.text()).replace('"rev":1', '"rev":7')
      return new Response(body, response)
    }
    expect(await (await tab.kept.read(tab.query, url, send)).text()).toBe(JSON.stringify(now))
    expect(states).toEqual([expect.any(String), undefined])
    isSpoiled = false
    expect(await (await tab.kept.read(tab.query, url, send)).text()).toBe(JSON.stringify(now))
    expect(states.slice(2)).toEqual([undefined])
  })

  const untouched: [string, (event: H3Event) => unknown][] = [
    ['an ETag of its own', (event) => (event.res.headers.set('etag', '"1"'), answer())],
    ['a type of its own', (event) => (event.res.headers.set('content-type', 'application/geo+json'), answer())],
    ['a status of its own', (event) => ((event.res.status = 202), answer())],
    ['a stream', () => new Response('{"rows":[]}').body],
    ['a Response', () => Response.json(answer())],
    ['a file', () => new Blob(['{}'], { type: 'application/json' })],
    ['a text', () => 'text'],
    ['nothing', () => null],
  ]
  test.each(untouched)('%s passes as it is', async (_name, make) => {
    const tab = open(make)
    const plain = new H3({ silent: true }).all('/api/x', defineAuthenticatedEventHandler(make))
    const expected = await (await plain.request('/api/x')).text()
    expect([(await tab.read()).text, (await tab.read()).text]).toEqual([expected, expected])
    expect(tab.ways).toEqual([null, null])
  })

  test('an answer of over a million letters is sent whole and names no state', async () => {
    const big = answer(0, 12_000)
    const tab = open(() => big)
    expect((await tab.read()).text).toBe(JSON.stringify(big))
    expect(tab.ways).toEqual([null])
  })

  test('a request without a state gets what it always got', async () => {
    const app = new H3({ silent: true }).all(
      '/api/x',
      defineAuthenticatedEventHandler(() => answer()),
    )
    const plain = await app.request('/api/x')
    expect([plain.headers.get(STATE_HEADER), await plain.text()]).toEqual([null, JSON.stringify(answer())])
    const post = await app.request('/api/x', { method: 'POST', headers: { [STATE_HEADER]: 'none' } })
    expect(post.headers.get(STATE_HEADER)).toBeNull()
  })
})

describe('what the pod remembers', () => {
  const ask = async (body: unknown, state: string): Promise<[way: string, name: string]> => {
    const app = new H3({ silent: true }).all(
      '/api/x',
      defineAuthenticatedEventHandler(() => body),
    )
    const response = await app.request('/api/x', { headers: { [STATE_HEADER]: state } })
    const [way = '', name = ''] = response.headers.get(STATE_HEADER)!.split(' ')
    return [way, name]
  }
  const others = async (n: number, rows: number, from = 0) => {
    for (let i = from; i < from + n; i += 1) await ask({ ...answer(0, rows), i }, 'none')
  }

  test('five thousand states: the one nobody has asked for longest is forgotten first', async () => {
    const [, used] = await ask(answer(), 'none')
    const [, unused] = await ask({ ...answer(), other: true }, 'none')
    await others(4000, 5)
    await ask(answer(), used)
    await others(1500, 5, 4000)
    expect(await ask(answer(1), used)).toEqual(['difference', expect.any(String)])
    expect((await ask({ ...answer(1), other: true }, unused))[0]).toBe('whole')
  })

  test('a million rows in all', async () => {
    const [, first] = await ask(answer(), 'none')
    const rows = Array.from({ length: 50_000 }, (_, id) => ({ id }))
    for (let i = 0; i < 21; i += 1) await ask({ i, rows }, 'none')
    expect((await ask(answer(1), first))[0]).toBe('whole')
  })

  test('an hour', async () => {
    const [, first] = await ask(answer(), 'none')
    const now = performance.now()
    const clock = spyOn(performance, 'now').mockImplementation(() => now + 61 * 60_000)
    try {
      await others(1, 5)
      expect((await ask(answer(1), first))[0]).toBe('whole')
    } finally {
      clock.mockRestore()
    }
  })
})

describe('a pushed difference', () => {
  test('the next read is answered without a request, once', async () => {
    let now = answer()
    const tab = open(() => now)
    await tab.read()
    const from = tab.last().headers.get(STATE_HEADER)!.split(' ')[1]!
    now = answer(1)
    const app = new H3({ silent: true }).all(
      '/api/x',
      defineAuthenticatedEventHandler(() => now),
    )
    const pushed = (await (await app.request('/api/x', { headers: { [STATE_HEADER]: from } })).json()) as Difference

    expect(tab.kept.push(tab.query, { ...pushed, from: 'another' })).toBe(false)
    expect(tab.kept.push(tab.query, { ...pushed, to: 'another' })).toBe(false)
    expect(tab.kept.push(tab.query, pushed)).toBe(true)
    expect((await tab.read()).text).toBe(JSON.stringify(answer(1)))
    expect(tab.ways).toEqual(['whole'])
    await tab.read()
    expect(tab.ways).toEqual(['whole', 'same'])
  })
})
