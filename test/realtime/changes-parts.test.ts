import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { drizzle as bunDrizzle } from 'drizzle-orm/bun-sql'
import { drizzle } from 'drizzle-orm/postgres-js'

import { type ChangesMessage, createChanges } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { tables } from '../../src/voice/live.ts'
import { addAnswer, addMessage, markRead } from '../../src/voice/messages.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { forgetPerson, markSeen, movePerson } from '../../src/voice/persons.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'

/* What the package's own tables tell, by the very writes of `/voice`, over a real Postgres. */

setDefaultTimeout(60_000)

let database: TestDatabase
let db: ReturnType<typeof drizzle>
beforeAll(async () => {
  database = await openTestDatabase(176)
  await database.client`drop schema if exists nuxt_stack_realtime, nuxt_stack_voice, nuxt_stack_uploads, nuxt_stack_operations cascade`
  await voiceSchema().run(database.client, () => {})
  const said: string[] = []
  await realtimeSchema().run(database.client, (line) => said.push(line))
  expect(said.filter((line) => line.endsWith('is watched'))).toHaveLength(4)
  db = drizzle({ client: database.client })
})
afterAll(() => database.client.end())

/** The words of the log since the last call with whom each tells, merged as a pass of the reader merges them. */
async function told(): Promise<string[]> {
  const rows = await database.client<Array<{ tab: string; rows: { person: string }[] | null }>>`
    with gone as (delete from nuxt_stack_realtime.log returning *) select tab, rows from gone`
  const lines = rows.flatMap(({ tab, rows: own }) =>
    (own ?? [{ person: 'anybody' }]).map(({ person }) => `${tab} ${person}`),
  )
  return [...new Set(lines)].toSorted()
}

const CHAT = 'nuxt-stack/voice'
const say = (person: string): Promise<number> =>
  db.transaction((tx) =>
    addMessage(tx, person, { text: 'x', page: '', path: '/', context: [], files: [] }, [], undefined),
  )

test('a word, its answer, the mark of reading and the news seen tell their person; the bookkeeping tells nobody', async () => {
  const id = await say('anna')
  expect(await told()).toEqual([`${CHAT} anna`])
  await db.transaction((tx) => addAnswer(tx, id, 'boss', 'y'))
  expect(await told()).toEqual([`${CHAT} anna`])
  const [reply] = await database.client<Array<{ id: number }>>`select id from nuxt_stack_voice.replies`
  await markRead(db, 'anna', [reply!.id])
  expect(await told()).toEqual([`${CHAT} anna`])
  await markSeen(db, 'anna', '2026.12.26-1')
  expect(await told()).toEqual(['nuxt-stack/voice-seen anna'])

  await database.client`update nuxt_stack_voice.messages set printed_at = now(), signal = true, transcript_signal = true`
  await database.client`update nuxt_stack_voice.replies set told_at = now(), tell_tries = 1`
  expect(await told()).toEqual([])
})

test('messages that go to another login tell both, deleted ones their former owner', async () => {
  await db.transaction((tx) => movePerson(tx, 'anna', 'anna-2'))
  expect(await told()).toEqual([
    `${CHAT} anna`,
    `${CHAT} anna-2`,
    'nuxt-stack/voice-seen anna',
    'nuxt-stack/voice-seen anna-2',
  ])
  await db.transaction((tx) => forgetPerson(tx, 'anna-2'))
  expect(await told()).toEqual([`${CHAT} anna-2`, 'nuxt-stack/voice-seen anna-2'])
})

test('a portal whose drizzle stands on Bun.SQL is read just as well', async () => {
  const client = new Bun.SQL(database.url, { max: 2, prepare: false })
  const messages: ChangesMessage[] = []
  const changes = createChanges({
    tables,
    db: bunDrizzle({ client }),
    publish: async (own) => {
      messages.push(...own.map(({ to, frame }) => ({ to, frame })))
      return own.map(() => 'told')
    },
  })
  changes.start()
  expect(await changes.missing()).toEqual([])
  await say('boris')
  await until('the message', async () => (messages.length > 0 ? true : undefined))
  await changes.stop()
  await client.end()
  expect(messages).toMatchObject([{ to: ['user/boris', 'group/nuxt-stack.voice'], frame: { t: CHAT } }])
})
