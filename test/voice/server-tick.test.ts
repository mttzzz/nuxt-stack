import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { defineAbility } from '../../src/access/index.ts'
import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { createUploads } from '../../src/uploads/index.ts'
import { fileRule } from '../../src/uploads/rules.ts'
import { provideBuild } from '../../src/voice/core.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { defineVoice, type VoiceOptions } from '../../src/voice/server.ts'
import type { NewsFile } from '../../src/voice/types.ts'
import { until } from '../jobs/until.ts'
import { openStorage } from '../uploads/kit.ts'
import { linesIn, openVoiceDatabase, PEOPLE, type VoiceTestDatabase } from './server-kit.ts'

/* The tick on real Postgres: what must happen once per portal happens once, with several pods at it. */

setDefaultTimeout(120_000)

const entry = (version: string, answers: number[]): NewsFile => ({
  version,
  date: version.slice(0, 10).replaceAll('.', '-'),
  title: 'Отбор по модели',
  line: 'Сделали отбор',
  html: '<p>Сделали отбор</p>',
  for: [],
  answers,
})

let database: VoiceTestDatabase
let output = ''
const changes: string[][] = []
const voiceLog = createLogger('voice')
const written = spyOn(process.stdout, 'write')

beforeAll(async () => {
  database = await openVoiceDatabase(131)
  written.mockImplementation((chunk: string | Uint8Array) => {
    output += String(chunk)
    return true
  })
})
afterAll(async () => {
  written.mockRestore()
  await database?.close()
})
beforeEach(async () => {
  await database.reset()
  provideBuild({ project: 'my-app', news: [] })
  output = ''
  changes.length = 0
})

type Tell = NonNullable<VoiceOptions['tell']>

const record: Tell = async (tx, { person, title, text, path }) => {
  await tx.execute(sql`insert into tells (person, title, text, path) values (${person}, ${title}, ${text}, ${path})`)
}

/** The server part as one pod has it: its own pool. */
const pod = (extra: Partial<VoiceOptions> = {}) =>
  defineVoice({
    db: database.pod(),
    team: 'Команда портала',
    people: async (ids) => PEOPLE.filter(({ id }) => ids.includes(id)),
    answers: defineAbility(() => true),
    tell: record,
    changed: (ids) => changes.push(ids),
    ...extra,
  })

async function message(values: Record<string, unknown> = {}): Promise<number> {
  const row = {
    person: 'anna',
    text: 'Не хватает отбора по модели',
    page: 'Заявки',
    path: '/claims?deal=7#top',
    ...values,
  }
  const [added] = await database.client<Array<{ id: number }>>`
    insert into nuxt_stack_voice.messages ${database.client(row)} returning id`
  return added!.id
}

async function reply(messageId: number, { isTeam = true, ago = '3 minutes', text = 'Сделаем' } = {}): Promise<number> {
  const [added] = await database.client<Array<{ id: number }>>`
    insert into nuxt_stack_voice.replies (message_id, author, is_team, text, created_at)
    values (${messageId}, ${isTeam ? 'boss' : 'anna'}, ${isTeam}, ${text}, now() - ${ago}::interval) returning id`
  return added!.id
}

/** Starts the passes while the rows of `table` are held, and lets them go only once each has either ended or waits for a lock: so they meet
 *  in the middle of a step, as two pods do at the worst moment. */
async function meeting(table: 'messages' | 'announcements', passes: (() => Promise<unknown>)[]): Promise<void> {
  const release = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  const holder = database.client.begin(async (tx) => {
    await tx`select 1 from ${tx(`nuxt_stack_voice.${table}`)} for update`
    held.resolve()
    await release.promise
  })
  await held.promise
  let ended = 0
  const running = passes.map((pass) => pass().finally(() => (ended += 1)))
  await until('every pass at the held row', async () => {
    const [row] = await database.client`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`
    return (row!.waiting as number) + ended >= passes.length ? true : undefined
  })
  release.resolve()
  await Promise.all([holder, ...running])
}

const tells = () => database.client`select person, title, text, path from tells order by n`
const replyRow = async (id: number) =>
  (
    await database.client`
      select told_at is not null as told, tell_tries as tries from nuxt_stack_voice.replies where id = ${id}`
  )[0]
const lines = () => linesIn(output).map(({ id, what, state }) => `${String(id)} ${what} ${state}`)

describe('telling', () => {
  test('an answer unread for two minutes is told once, with a second pod coming while the first is telling', async () => {
    const first = await message()
    const due = await reply(first)
    await reply(await message(), { ago: '1 minute' })
    const telling = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const slow: Tell = async (tx, notice) => {
      await record(tx, notice)
      telling.resolve()
      await release.promise
    }
    const running = pod({ tell: slow }).tick()
    await telling.promise

    /* The claimed answer is passed by, not waited for: this pass ends while the first pod still holds it. */
    await pod().tick()
    release.resolve()
    await running
    await pod().tick()

    expect([...(await tells())]).toEqual([
      { person: 'anna', title: 'Ответ на ваше сообщение', text: 'Сделаем', path: `/?voice=${String(first)}` },
    ])
    expect(await replyRow(due)).toEqual({ told: true, tries: 0 })
  })

  test('an answer read in the portal meanwhile is never told', async () => {
    const answer = await reply(await message())
    await database.client`update nuxt_stack_voice.replies set read_at = now() where id = ${answer}`

    await pod().tick()

    expect(await tells()).toHaveLength(0)
  })

  test('a `tell` that throws is tried once a tick, leaves nothing behind and stops after five; its words go nowhere', async () => {
    const answer = await reply(await message())
    let calls = 0
    const broken: Tell = async (tx, notice) => {
      calls += 1
      await record(tx, notice)
      throw new Error('550 anna@example.com: mailbox of Анна Кравец is full')
    }
    const failed = spyOn(voiceLog, 'error')
    const tried = spyOn(voiceLog, 'info')
    const voice = pod({ tell: broken })

    for (let tick = 0; tick < 7; tick += 1) await voice.tick()

    expect(calls).toBe(5)
    expect(await tells()).toHaveLength(0)
    expect(await replyRow(answer)).toEqual({ told: false, tries: 5 })
    expect(failed).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([...failed.mock.calls, ...tried.mock.calls])).not.toMatch(/anna@|Анна|Сделаем/u)
    failed.mockRestore()
    tried.mockRestore()
  })

  test('a pod killed between the claim and the commit loses nothing', async () => {
    const answer = await reply(await message())
    const doomed = Bun.spawn(['bun', join(import.meta.dir, 'server-doomed.ts'), database.url], {
      stdout: 'ignore',
      stderr: 'inherit',
    })
    await doomed.exited
    expect(doomed.signalCode).toBe('SIGKILL')
    expect(await tells()).toHaveLength(0)
    expect(await replyRow(answer)).toEqual({ told: false, tries: 0 })

    await pod().tick()

    expect(await tells()).toHaveLength(1)
    expect(await replyRow(answer)).toEqual({ told: true, tries: 0 })
  })
})

describe('fulfilled by an entry', () => {
  test('once per message and entry with two pods at once; a message written into since stays open', async () => {
    const fresh = await message()
    const followed = await message()
    await reply(followed, { isTeam: false, text: 'И ещё кнопку' })
    const answered = await message({ state: 'answered' })
    await reply(answered, { isTeam: false, text: 'И ещё' })
    await reply(answered)
    await database.client`update nuxt_stack_voice.replies set read_at = now()`
    provideBuild({ project: 'my-app', news: [entry('2026.12.26-1', [fresh, followed, answered, 999])] })
    const warned = spyOn(voiceLog, 'warn')

    await meeting('messages', [() => pod().tick(), () => pod().tick()])
    await pod().tick()

    const rows = await database.client`
      select m.id, m.state, count(r.id)::int as replies
      from nuxt_stack_voice.messages m
      left join nuxt_stack_voice.replies r on r.message_id = m.id and r.news_version = '2026.12.26-1'
      group by m.id order by m.id`
    expect([...rows]).toEqual([
      { id: fresh, state: 'done', replies: 1 },
      { id: followed, state: 'open', replies: 1 },
      { id: answered, state: 'done', replies: 1 },
    ])
    expect(lines().toSorted()).toEqual([`${fresh} reply closed`, `${followed} reply open`, `${answered} reply closed`])
    expect(warned.mock.calls.filter(([text]) => text.includes('answers'))).toHaveLength(1)
    warned.mockRestore()
  })

  test('the reply is told with the title and the line of the entry, two minutes later', async () => {
    const first = await message()
    provideBuild({ project: 'my-app', news: [entry('2026.12.26-1', [first])] })
    await pod().tick()
    expect(await tells()).toHaveLength(0)
    await database.client`update nuxt_stack_voice.replies set created_at = now() - interval '3 minutes'`

    await pod().tick()

    expect([...(await tells())]).toEqual([
      { person: 'anna', title: 'Сделано: Отбор по модели', text: 'Сделали отбор', path: `/?voice=${String(first)}` },
    ])
  })
})

describe('reminders and the command', () => {
  test('an open message is printed again once an hour has passed, once whatever the number of pods', async () => {
    const old = new Date(Date.now() - 61 * 60_000)
    const waiting = await message({ printed_at: old })
    const followed = await message({ printed_at: old })
    await reply(followed, { isTeam: false })
    await message({ printed_at: new Date(Date.now() - 30 * 60_000) })
    await message({ state: 'answered', printed_at: old })

    await meeting('messages', [() => pod().tick(), () => pod().tick()])
    await pod().tick()

    expect(lines().toSorted()).toEqual([`${waiting} message open`, `${followed} reply open`])
    expect(linesIn(output).map(({ raw }) => raw)).toContain(
      `people-voice {"key":"my-app/${waiting}","project":"my-app","id":${waiting},"page":"/claims","what":"message","state":"open"}`,
    )
  })

  test('what was written past the server is printed and signalled once', async () => {
    const taken = await message({ state: 'taken', signal: true })

    await meeting('messages', [() => pod().tick(), () => pod().tick()])

    expect(lines()).toEqual([`${taken} message taken`])
    expect(changes).toEqual([['anna', 'team']])
  })

  test('a failed step stops no other', async () => {
    const waiting = await message({ printed_at: new Date(Date.now() - 61 * 60_000) })
    await reply(await message({ state: 'answered' }))
    const failed = spyOn(voiceLog, 'error')
    await database.client`alter table tells rename to tells_away`
    await database.client`alter table nuxt_stack_voice.fulfilled rename to fulfilled_away`
    provideBuild({ project: 'my-app', news: [entry('2026.12.26-1', [waiting])] })
    try {
      await pod().tick()
    } finally {
      await database.client`alter table tells_away rename to tells`
      await database.client`alter table nuxt_stack_voice.fulfilled_away rename to fulfilled`
    }

    expect(lines()).toEqual([`${waiting} message open`])
    expect(failed).toHaveBeenCalled()
    failed.mockRestore()
  })
})

describe('files', () => {
  test('the files of a forgotten person are erased, and neither clean-up speaks of the other one', async () => {
    const storage = openStorage()
    const key = 'nuxt-stack/voice/forgotten/scan.pdf'
    await storage.put({ key, body: new TextEncoder().encode('%PDF-1.7'), contentType: 'application/pdf' })
    const voice = pod({ storage })
    await message({
      person: 'forgotten',
      files: database.client.json([{ key, name: 'снимок.pdf', type: 'application/pdf', size: 8 }]),
    })
    const warned = spyOn(createLogger('uploads'), 'warn')
    await database.client`
      insert into nuxt_stack_uploads.tickets (key, purpose, target, user_id, name, type, size, expires_at)
      values ('voice-test/deal', 'deal', '1', 'anna', 'a', 'b', 1, now() - interval '2 hours')`

    await voice.forget('forgotten')
    await voice.tick()

    expect(await storage.head(key)).toBeNull()
    const [left] = await database.client`select count(*)::int as messages from nuxt_stack_voice.messages`
    expect(left).toEqual({ messages: 0 })
    expect(warned).not.toHaveBeenCalled()

    await database.client`
      insert into nuxt_stack_uploads.tickets (key, purpose, target, user_id, name, type, size, expires_at)
      values ('voice-test/mine', 'nuxt-stack/voice', 'anna', 'anna', 'a', 'b', 1, now() - interval '2 hours')`
    await createUploads({
      db: database.pod(),
      storage,
      purposes: { deal: { rule: fileRule({ maxMb: 1 }), folder: (deal) => `voice-test/${deal}` } },
    }).collect()

    expect(warned).not.toHaveBeenCalled()
    const rows = await database.client`select key from nuxt_stack_uploads.tickets order by key`
    expect(rows.map((row) => row.key)).toEqual(['voice-test/mine'])
    warned.mockRestore()
  })
})

describe('migrator step', () => {
  test('a role of the pods of its own reads and writes every table, and a second run changes nothing', async () => {
    const role = 'nuxt_stack_voice_pods'
    await database.client`
      do $$ begin create role nuxt_stack_voice_pods; exception when duplicate_object then null; end $$`
    await voiceSchema({ appRole: role }).run(database.client, () => undefined)
    await voiceSchema({ appRole: role }).run(database.client, () => undefined)
    const client = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} })
    try {
      await client`set role nuxt_stack_voice_pods`
      const db = drizzle({ client })
      const voice = defineVoice({
        db,
        team: 'Команда портала',
        people: async () => [],
        answers: defineAbility(() => true),
      })
      await client`
        insert into nuxt_stack_voice.messages (person, text) values ('anna', 'a')`
      await client`
        insert into nuxt_stack_voice.replies (message_id, is_team, text) values (1, true, 'b')`
      await client`insert into nuxt_stack_voice.seen (person, version) values ('anna', '2026.12.26-1')`
      await client`insert into nuxt_stack_voice.announcements (version, expires_at) values ('2026.12.26-1', now())`
      await client`insert into nuxt_stack_voice.announcement_views (announcement_id, person) values (1, 'anna')`
      await client`insert into nuxt_stack_voice.fulfilled values (1, '2026.12.26-1')`
      const summary = await voice.summary({ id: 'anna', permissions: [] }, { impersonatedBy: null })
      expect(summary).toMatchObject({ unread: 1, waiting: 1, seen: '2026.12.26-1' })

      await voice.forget('anna')

      const [left] = await client`
        select (select count(*) from nuxt_stack_voice.replies) + (select count(*) from nuxt_stack_voice.seen)
          + (select count(*) from nuxt_stack_voice.announcement_views) + (select count(*) from nuxt_stack_voice.fulfilled) as rows`
      expect(Number(left!.rows)).toBe(0)
    } finally {
      await client.end({ timeout: 5 })
    }
  })
})
