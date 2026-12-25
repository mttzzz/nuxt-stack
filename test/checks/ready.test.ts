import { afterAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'

import { askChecks, bannedStillSignedIn, type Check, interruptedOperations } from '../../src/checks/index.ts'
import { operations } from '../../src/operations/schema.ts'
import { openOperationsDatabase } from '../operations/database.ts'
import { createAuth, impersonate, register, signIn } from '../sessions/auth.ts'
import { openSessionsDatabase, session, user } from '../sessions/database.ts'

/* The ready-made questions on real tables: the package's migrator creates the operation keys, Better
   Auth creates the sessions. */

setDefaultTimeout(30_000)

const work = await openOperationsDatabase(111)
const people = await openSessionsDatabase(112)
const auth = createAuth(people)

beforeEach(() => people.clear())
afterAll(() => Promise.all([work.close(), people.client.end()]))

const idsOf = async (db: Parameters<typeof askChecks>[0]['db'], check: Check) => {
  const [answer] = await askChecks({ db, checks: { check } })
  expect(answer?.failure).toBeUndefined()
  /* The response is ordered by the database's sorting rules, not JavaScript's. */
  return answer?.ids.toSorted()
}

test('действие, чей под умер посреди работы: идущее, сделанное и отказанное — не оно', async () => {
  const row = { userId: 'u1', route: 'POST /api/orders?email=anna@example.com', boundaryLength: 0 }
  const long = new Date(Date.now() - 10 * 60_000)
  await work.db.insert(operations).values([
    { ...row, key: 'dead', state: 'running', heartbeatAt: long },
    { ...row, key: 'alive', state: 'running' },
    { ...row, key: 'done', state: 'done', heartbeatAt: long },
    { ...row, key: 'failed', state: 'failed', heartbeatAt: long },
  ])

  expect(await idsOf(work.db, interruptedOperations)).toEqual(['dead'])
})

test('заблокированный внутри: под своим именем и под чужим, куда его впустил вход «как»', async () => {
  const check = bannedStillSignedIn({ sessions: session, users: user })
  const ann = await register(people, auth, 'ann')
  const boss = await register(people, auth, 'boss', 'admin')
  const chief = await register(people, auth, 'chief', 'admin')
  const own = await signIn(auth, ann.email)
  const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
  expect(await idsOf(people.db, check)).toEqual([])

  /* `banUser` shuts down the user's own sessions, but a sign-in under another user's name stays. */
  const { cookie } = await signIn(auth, chief.email)
  await auth.api.banUser({ body: { userId: boss.id }, headers: new Headers({ cookie }) })
  expect(await idsOf(people.db, check)).toEqual([asAnn.id])

  /* A ban that bypasses Better Auth shuts nothing down. */
  await people.client`update "user" set banned = true where id = ${ann.id}`
  expect(await idsOf(people.db, check)).toEqual([asAnn.id, own.id].toSorted())

  await people.client`update "user" set ban_expires = now() - interval '1 hour'`
  expect(await idsOf(people.db, check)).toEqual([])
  await people.client`update "user" set ban_expires = now() + interval '1 hour'`
  await people.client`update "session" set expires_at = now() - interval '1 hour' where id = ${own.id}`
  expect(await idsOf(people.db, check)).toEqual([asAnn.id])
})
