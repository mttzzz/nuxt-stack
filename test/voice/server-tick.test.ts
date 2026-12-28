import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { defineAbility } from '../../src/access/index.ts'
import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { createUploads } from '../../src/uploads/index.ts'
import { fileRule } from '../../src/uploads/rules.ts'
import { voiceCommand } from '../../src/voice/command.ts'
import { provideBuild } from '../../src/voice/core.ts'
import { dispositionOf } from '../../src/voice/file-types.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { attachedOf } from '../../src/voice/routes.ts'
import {
  defineVoice,
  type InboxMessage,
  type InboxPage,
  type NewsPage,
  type VoiceMessage,
  type VoiceOptions,
  type VoiceReply,
  type VoiceSummary,
} from '../../src/voice/server.ts'
import { everyMinute } from '../../src/voice/tick.ts'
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

/** A file of a message, as `/uploads` would have left it. */
async function file(messageId: number, values: Record<string, unknown> = {}): Promise<string> {
  const row = {
    message_id: messageId,
    key: `nuxt-stack/voice/anna/${crypto.randomUUID()}`,
    name: 'запись.webm',
    type: 'audio/webm',
    size: 8,
    ...values,
  }
  const [added] = await database.client<Array<{ id: string }>>`
    insert into nuxt_stack_voice.files ${database.client(row)} returning id`
  return added!.id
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
      `people-voice {"key":"my-app/${waiting}","project":"my-app","id":${waiting},"page":"/claims","what":"message","state":"open","voice":0,"said":1}`,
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
    await file(await message({ person: 'forgotten' }), { key, name: 'снимок.pdf', type: 'application/pdf' })
    const warned = spyOn(createLogger('uploads'), 'warn')
    await database.client`
      insert into nuxt_stack_uploads.tickets (key, purpose, target, user_id, name, type, size, expires_at)
      values ('voice-test/deal', 'deal', '1', 'anna', 'a', 'b', 1, now() - interval '2 hours')`

    await voice.forget('forgotten')
    await voice.tick()

    expect(await storage.head(key)).toBeNull()
    const [left] = await database.client`
      select (select count(*) from nuxt_stack_voice.messages) + (select count(*) from nuxt_stack_voice.files) as rows`
    expect(Number(left!.rows)).toBe(0)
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

  test('a row deleted by any road releases its object, and only an object of the package’s own folder', async () => {
    const id = await message()
    await file(id, { key: 'nuxt-stack/voice/anna/own' })
    await file(id, { key: 'deals/1/someone-else' })
    await file(id, { key: 'nuxt-stack/voice/anna/reply', reply_id: await reply(id, { isTeam: false }) })

    await database.client`delete from nuxt_stack_voice.messages where id = ${id}`

    const released = await database.client`
      select key, purpose, expires_at < now() as due from nuxt_stack_uploads.tickets order by key`
    expect([...released]).toEqual([
      { key: 'nuxt-stack/voice/anna/own', purpose: 'nuxt-stack/voice', due: true },
      { key: 'nuxt-stack/voice/anna/reply', purpose: 'nuxt-stack/voice', due: true },
    ])
  })

  test('the files of one message together are 500 MB at most, and a recording is sound a browser makes', () => {
    const uploaded = (type: string, mb: number) => ({ key: 'k', name: 'n', type, size: mb * 1024 * 1024 })
    const recording = { seconds: 1, peaks: [] }
    const taken = (type: string) => () => attachedOf([{ key: 'k', recording }], [uploaded(type, 1)])

    expect(attachedOf([{ key: 'a' }, { key: 'b' }], [uploaded('a/b', 200), uploaded('a/b', 300)])).toHaveLength(2)
    expect(() => attachedOf([{ key: 'a' }, { key: 'b' }], [uploaded('a/b', 200), uploaded('a/b', 301)])).toThrow(
      'Файлы вместе больше 500 МБ',
    )
    for (const type of [
      'audio/webm',
      'audio/webm;codecs=opus',
      'audio/mp4; codecs="mp4a.40.2"',
      'audio/ogg; codecs=opus',
      'audio/mpeg',
    ]) {
      expect(taken(type)).not.toThrow()
    }
    for (const type of ['video/webm', 'audio/wav', 'text/html', 'audio/webm, text/html', 'audio/webm;x=",text/html"']) {
      expect(taken(type)).toThrow('в этом формате не принимается')
    }
  })

  test('only a file that runs nothing of its own opens in the browser', () => {
    const opens = (type: string) => dispositionOf('a', type).startsWith('inline;')

    expect(['image/png', 'video/mp4', 'audio/webm;codecs=opus', 'application/pdf'].filter(opens)).toHaveLength(4)
    const downloads = [
      'image/svg+xml',
      'text/html',
      'application/xhtml+xml',
      'video/x+xml',
      'text/xml',
      'application/octet-stream',
      'image/png, text/html',
      'image/png;x=1, text/html',
      'audio/webm;codecs=opus, text/html',
    ]
    expect(downloads.filter(opens)).toEqual([])
    expect(dispositionOf("o'brien (1).png", 'image/png')).toBe("inline; filename*=UTF-8''o%27brien%20%281%29.png")
  })
})

describe('transcripts', () => {
  const command = (...args: string[]) => voiceCommand(args, { url: database.url, input: async () => 'слышно хорошо\n' })

  test('one written while the message is being answered keeps both, and two pods say it once', async () => {
    const id = await message()
    const recording = await file(id, { seconds: 5, peaks: database.client.json([1, 2]) })
    const locked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const answering = database.client.begin(async (tx) => {
      await tx`select 1 from nuxt_stack_voice.messages where id = ${id} for update`
      await tx`insert into nuxt_stack_voice.replies (message_id, author, is_team, text) values (${id}, 'boss', true, 'да')`
      await tx`update nuxt_stack_voice.messages set state = 'answered' where id = ${id}`
      locked.resolve()
      await release.promise
    })
    await locked.promise
    const transcribed = command('transcript', String(id), recording)
    await until('the command at the answered row', async () => {
      const [row] = await database.client`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`
      return row!.waiting === 1 ? true : undefined
    })
    release.resolve()
    await Promise.all([answering, transcribed])

    await meeting('messages', [() => pod().tick(), () => pod().tick()])

    const [row] = await database.client`
      select m.state, f.transcript, m.transcript_signal from nuxt_stack_voice.messages m
      join nuxt_stack_voice.files f on f.message_id = m.id`
    expect(row).toEqual({ state: 'answered', transcript: 'слышно хорошо', transcript_signal: false })
    expect(linesIn(output).map(({ what, state, voice }) => [what, state, voice])).toEqual([['transcript', 'closed', 0]])
    expect(changes).toEqual([['anna', 'team']])
  })

  test('one that meets a deletion of its message waits for it and finds no recording, with no deadlock', async () => {
    const id = await message()
    const recording = await file(id, { seconds: 5 })
    const locked = Promise.withResolvers<void>()
    const blocked = Promise.withResolvers<void>()
    const deleting = database.client.begin(async (tx) => {
      await tx`select 1 from nuxt_stack_voice.messages where id = ${id} for update`
      locked.resolve()
      await blocked.promise
      await tx`delete from nuxt_stack_voice.messages where id = ${id}`
    })
    await locked.promise
    const transcribed = command('transcript', String(id), recording).catch((error: unknown) => (error as Error).message)
    await until('the command at the row', async () => {
      const [row] = await database.client`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`
      return row!.waiting === 1 ? true : undefined
    })
    blocked.resolve()

    await deleting
    expect(await transcribed).toBe(`Записи ${recording} у сообщения #${String(id)} нет`)
  })

  test('the reminder counts the recordings nobody has read, replies included', async () => {
    const id = await message({ printed_at: new Date(Date.now() - 61 * 60_000) })
    await file(id, { seconds: 1 })
    await file(id, { seconds: 1, transcript: '' })
    await file(id, { seconds: 1, failed: true })
    await file(id, { seconds: 1, reply_id: await reply(id, { isTeam: false }) })
    await file(id)

    await pod().tick()

    expect(linesIn(output).map(({ voice }) => voice)).toEqual([2])
  })
})

describe('the first read', () => {
  const visit = { impersonatedBy: null }
  const anna = { id: 'anna', permissions: [] }

  /** Entries newest first: each is `to` and, for one of an audience, its name. */
  const newsOf = (entries: [to: string | undefined, audience?: string][]): NewsFile[] =>
    entries.map(([to, audience], index) => ({
      ...entry(`2026.12.26-${String(entries.length - index)}`, []),
      ...(to !== undefined && { to }),
      for: audience === undefined ? [] : [audience],
    }))

  test('of every page the newest five, so entries of one page push out nothing of another’s', async () => {
    provideBuild({
      project: 'my-app',
      news: newsOf([
        ...Array.from({ length: 30 }, (): [string] => ['/claims']),
        ['/deals'],
        ...Array.from({ length: 7 }, (): [undefined] => [undefined]),
        ['/claims'],
      ]),
    })

    const summary: VoiceSummary = await pod().summary(anna, visit)

    expect(summary.news.map(({ version, to }) => [version, to])).toEqual([
      ...[39, 38, 37, 36, 35].map((number) => [`2026.12.26-${String(number)}`, '/claims']),
      ['2026.12.26-9', '/deals'],
      ...[8, 7, 6, 5, 4].map((number) => [`2026.12.26-${String(number)}`, undefined]),
    ])
    expect(summary.totals).toEqual([
      { to: '/claims', count: 31 },
      { to: '/deals', count: 1 },
      { to: null, count: 7 },
    ])
  })

  test('audiences asked of the database are waited for, once for the request', async () => {
    provideBuild({
      project: 'my-app',
      news: newsOf([
        ['/claims', 'admin'],
        ['/deals', 'sales'],
      ]),
    })
    await database.client`
      insert into nuxt_stack_voice.announcements (version, expires_at, started_by)
      values ('2026.12.26-2', now() + interval '1 day', 'boss')`
    let asked = 0
    const voice = pod({
      audiences: async () => {
        asked += 1
        const [row] = await database.client`select 'admin' as name`
        return [row!.name as string]
      },
    })

    const summary = await voice.summary(anna, visit)

    expect(summary.totals).toEqual([{ to: '/claims', count: 1 }])
    expect(summary.announcement?.version).toBe('2026.12.26-2')
    expect(asked).toBe(1)
  })
})

describe('two logins made one', () => {
  const bothWrote = async () => {
    const own = await message({ person: 'anna' })
    const old = await message({ person: 'anna-old' })
    await reply(old, { isTeam: false })
    await database.client`update nuxt_stack_voice.replies set author = 'anna-old' where message_id = ${old}`
    const answered = await message({ person: 'boris' })
    await reply(answered)
    await database.client`update nuxt_stack_voice.replies set author = 'anna-old' where message_id = ${answered}`
    await file(old, { key: 'nuxt-stack/voice/anna-old/a' })
    await database.client`
      insert into nuxt_stack_voice.seen (person, version) values ('anna', '2026.12.26-9'), ('anna-old', '2026.12.26-10'),
        ('boris', '2026.12.26-1'), ('boris-old', '2026.12.25-7')`
    await database.client`
      insert into nuxt_stack_voice.announcements (version, expires_at, started_by, ended_at)
      values ('2026.12.26-1', now(), 'anna-old', now()), ('2026.12.26-2', now(), 'boss', now())`
    await database.client`
      insert into nuxt_stack_voice.announcement_views (announcement_id, person) values (1, 'anna'), (1, 'anna-old'), (2, 'anna-old')`
    return { own, old, answered }
  }
  const state = async () => ({
    messages:
      await database.client`select person, count(*)::int as n from nuxt_stack_voice.messages group by person order by person`,
    authors: await database.client`select author from nuxt_stack_voice.replies order by id`,
    seen: await database.client`select person, version from nuxt_stack_voice.seen order by person`,
    views: await database.client`
      select announcement_id as id, person from nuxt_stack_voice.announcement_views order by announcement_id, person`,
    launched: await database.client`select started_by from nuxt_stack_voice.announcements order by id`,
    files: await database.client`select key from nuxt_stack_voice.files`,
    released: await database.client`select key from nuxt_stack_uploads.tickets`,
  })
  const plain = async () => Object.fromEntries(Object.entries(await state()).map(([name, rows]) => [name, [...rows]]))

  test('everything of the one is the other’s, the newer news mark stays and no view is doubled', async () => {
    await bothWrote()
    const voice = pod()

    await voice.move('anna-old', 'anna')
    await voice.move('boris-old', 'boris')

    expect(await plain()).toEqual({
      messages: [
        { person: 'anna', n: 2 },
        { person: 'boris', n: 1 },
      ],
      authors: [{ author: 'anna' }, { author: 'anna' }],
      seen: [
        { person: 'anna', version: '2026.12.26-10' },
        { person: 'boris', version: '2026.12.26-1' },
      ],
      views: [
        { id: 1, person: 'anna' },
        { id: 2, person: 'anna' },
      ],
      launched: [{ started_by: 'anna' }, { started_by: 'boss' }],
      /* The object stays where it was uploaded. */
      files: [{ key: 'nuxt-stack/voice/anna-old/a' }],
      released: [],
    })
    await voice.forget('anna')
    expect((await plain()).released).toEqual([{ key: 'nuxt-stack/voice/anna-old/a' }])
  })

  test('a person moved onto themselves loses nothing', async () => {
    await bothWrote()
    const before = await plain()

    await pod().move('anna', 'anna')
    await pod().move('anna-old', 'anna-old')

    expect(await plain()).toEqual(before)
  })

  test('in the caller’s transaction a move and a deletion go or stay with it', async () => {
    await bothWrote()
    const before = await plain()
    const db = database.pod()
    const voice = pod({ db })
    const refused = new Error('the caller gave up')

    for (const change of [
      (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => voice.move('anna-old', 'anna', tx),
      (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => voice.forget('anna-old', tx),
    ]) {
      await expect(
        db.transaction(async (tx) => {
          await change(tx)
          throw refused
        }),
      ).rejects.toBe(refused)
    }

    expect(await plain()).toEqual(before)
  })
})

describe('the types of the answers', () => {
  test('are exported for a project that changes them', () => {
    const answer: Pick<VoiceReply, 'files'> = { files: [] }
    const sent: Pick<VoiceMessage, 'replies'> = { replies: [] }
    const inbox: Pick<InboxPage, 'data'> & { one?: InboxMessage } = { data: [] }
    const news: Pick<NewsPage, 'total'> = { total: 0 }

    expect([answer.files, sent.replies, inbox.data, news.total]).toEqual([[], [], [], 0])
  })
})

describe('moving old rows in', () => {
  test('a project’s own insert … select gives a file its id', async () => {
    const id = await message()
    await database.client`drop table if exists old_files`
    await database.client`create table old_files (message integer, key text, name text, type text, size bigint)`
    await database.client`insert into old_files values (${id}, 'old/a.png', 'a.png', 'image/png', 3)`

    await database.client`
      insert into nuxt_stack_voice.files (message_id, key, name, type, size)
      select message, key, name, type, size from old_files`

    const [moved] = await database.client`select id, position, seconds, failed from nuxt_stack_voice.files`
    expect(moved).toMatchObject({ position: 0, seconds: null, failed: false })
    expect(moved!.id).toMatch(/^[\w-]{36}$/u)
    await database.client`drop table old_files`
  })
})

describe('migrator step', () => {
  test('a schema of an earlier version gets what it lacks once, and its rows stay', async () => {
    await database.client`insert into nuxt_stack_voice.messages (person, text) values ('anna', 'a')`
    await database.client`insert into nuxt_stack_voice.replies (message_id, is_team, text) values (1, true, 'b')`
    await database.client`alter table nuxt_stack_voice.replies drop column quoted, drop column page, drop column path`
    await database.client`alter table nuxt_stack_voice.messages drop column sent_as`
    const said: string[] = []
    const run = () =>
      voiceSchema().run(database.client, (words) => void (words === 'схема актуальна' || said.push(words)))
    await run()
    await run()
    expect(said).toEqual(['добавлены колонки: messages.sent_as, replies.quoted, replies.page, replies.path'])
    expect([...(await database.client`select text, quoted, page, path from nuxt_stack_voice.replies`)]).toEqual([
      { text: 'b', quoted: null, page: null, path: null },
    ])
  })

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
      await client`
        insert into nuxt_stack_voice.files (message_id, key, name, type, size)
        values (1, 'nuxt-stack/voice/anna/a', 'a', 'b', 1)`
      const summary = await voice.summary({ id: 'anna', permissions: [] }, { impersonatedBy: null })
      expect(summary).toMatchObject({ unread: 1, waiting: 1, seen: '2026.12.26-1' })

      await voice.forget('anna')

      const [left] = await client`
        select (select count(*) from nuxt_stack_voice.replies) + (select count(*) from nuxt_stack_voice.seen)
          + (select count(*) from nuxt_stack_voice.announcement_views) + (select count(*) from nuxt_stack_voice.fulfilled)
          + (select count(*) from nuxt_stack_voice.files) as rows`
      expect(Number(left!.rows)).toBe(0)
      const released = await client`select key from nuxt_stack_uploads.tickets`
      expect([...released]).toEqual([{ key: 'nuxt-stack/voice/anna/a' }])
    } finally {
      await client.end({ timeout: 5 })
    }
  })
})

test('the way to stop waits for the pass that is running; none begins after it', async () => {
  const gate = Promise.withResolvers<void>()
  const passes: boolean[] = []
  const began = Promise.withResolvers<void>()
  const stop = everyMinute(async (stopped) => {
    began.resolve()
    await gate.promise
    passes.push(stopped.aborted)
  })
  await began.promise
  const over = stop().then(() => 'over')
  expect(await Promise.race([over, Bun.sleep(50).then(() => 'waits')])).toBe('waits')
  gate.resolve()
  expect(await over).toBe('over')
  expect(passes).toEqual([true])

  let isRun = false
  await everyMinute(async () => void (isRun = true))()
  expect(isRun).toBe(false)
})
