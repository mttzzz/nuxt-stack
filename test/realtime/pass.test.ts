import { beforeEach, expect, test } from 'bun:test'

import { H3 } from 'nitro/h3'

import { defineSessionPlugin } from '../../src/access/server/index.ts'
import type { GateCalls, Position, RealtimePass } from '../../src/realtime/protocol.ts'
import { createRoutes } from '../../src/realtime/routes.ts'

/* What the server of a portal asks the gate for a pass, and when it reads the rights once more. The gate is a list of answers. */

type Body = GateCalls['token']['body']
type Answer = Partial<GateCalls['token']['answer']> | 'lost'

const at = (offset: number): Position => ({ offset, epoch: 'a' })
let answers: Answer[]
let asked: Body[]
let sessions: number

beforeEach(() => {
  Object.assign(process.env, { REALTIME_GATE_URL: 'http://gate.example.com', REALTIME_GATE_KEY: 'k' })
  asked = []
  sessions = 0
  defineSessionPlugin({
    async read() {
      sessions += 1
      const user = { id: '7', permissions: [`right-${String(sessions)}`] }
      return { headers: new Headers(), response: { user, session: { id: 's', token: 't' } } }
    },
  })()
})

async function ask(...all: Answer[]) {
  answers = all
  const { token } = createRoutes({}, async ({ user }) => [`user/${user.id}`, `group/${user.permissions[0]!}`], {
    async call(_gate, _name, body) {
      asked.push(body as Body)
      const answer = answers.shift()!
      return (
        answer === 'lost' ? { is: 'lost', why: '' } : { is: 'done', answer: { token: 'pass', ...answer } }
      ) as never
    },
  })
  const response = await new H3({ silent: true })
    .get('/token', token)
    .fetch(new Request('http://app.example.com/token'))
  return { status: response.status, pass: (await response.json()) as RealtimePass }
}

test('one question, and where the person stands goes to the tab', async () => {
  const { pass } = await ask({ at: at(4) })
  expect(pass).toMatchObject({ token: 'pass', positions: { 'user/7': at(4) } })
  expect([asked.length, sessions]).toEqual([1, 1])
  expect(asked[0]!.readMs).toBeWithin(0, 1000)
})

test('a gate of a former version: a pass as before', async () => {
  const { pass } = await ask({})
  expect(pass).not.toHaveProperty('positions')
  expect([asked.length, sessions]).toEqual([1, 1])
})

test('changed while they were read: read again, after the place the gate has named', async () => {
  const { pass } = await ask({ at: at(4), isStale: true }, { at: at(5) })
  expect(asked.map(({ circles, since }) => [circles[1], since])).toEqual([
    ['group/right-1', undefined],
    ['group/right-2', at(4)],
  ])
  expect(pass.positions).toEqual({ 'user/7': at(5) })
})

test('they change again and again: the pass goes out with the place before the last reading, and the tab sees that it is old', async () => {
  const stale = [4, 5, 6].map((offset) => ({ at: at(offset), isStale: true }))
  const { pass } = await ask(...stale)
  expect([asked.length, sessions]).toEqual([3, 3])
  expect(pass.positions).toEqual({ 'user/7': at(5) })
})

test('a gate that is silent is asked once', async () => {
  expect((await ask('lost')).status).toBe(503)
  expect(asked).toHaveLength(1)
})
