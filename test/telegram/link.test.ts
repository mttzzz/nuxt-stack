import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  type Mock,
  setDefaultTimeout,
  spyOn,
  test,
} from 'bun:test'

import { eq } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import { H3 } from 'nitro/h3'
import postgres from 'postgres'

import { defineSessionPlugin } from '../../src/access/server/index.ts'
import { lastWords } from '../../src/telegram/client.ts'
import { defineTelegramLink, type TelegramLinkOptions, webhookSecret } from '../../src/telegram/link/index.ts'
import { telegramSchema } from '../../src/telegram/link/migrate.ts'
import { ROUTES } from '../../src/telegram/link/route-table.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import {
  type BotReply,
  type BotRequest,
  type FakeBotApi,
  json,
  ok,
  redirectBotApi,
  startBotApi,
} from './fake-bot-api.ts'

/* What a project's code calls and what the bot's updates do, over a real Postgres and a fake Bot API on TCP. */

setDefaultTimeout(60_000)

const TOKEN = ['1234567890', `AAH${'k3_-'.repeat(8)}`].join(':')
const users = pgTable('users', { id: text('id').primaryKey(), telegramId: text('telegram_id') })

let database: TestDatabase
let pool: postgres.Sql
let secondPool: postgres.Sql
let db: ReturnType<typeof drizzle>
/* Another pod's. */
let otherDb: ReturnType<typeof drizzle>

let api: FakeBotApi
let redirect: Mock<typeof fetch>
/* What the next messages of a chat meet; the rest arrive. */
let replies: BotReply[] = []
let output: string[] = []
let consoleSpies: { mockRestore: () => void }[] = []

let token: string | undefined
let signals: string[] = []
let saves: [string, string | null][] = []
let beforeSave: (() => Promise<unknown>) | undefined

const words: TelegramLinkOptions['words'] = {
  hello: (person) => `hello ${person}`,
  connected: (persons) => `connected ${persons.join(',')}`,
  start: () => 'start',
  expired: (persons) => `expired ${persons.join(',')}`.trim(),
  goodbye: (persons) => `goodbye ${persons.join(',')}`,
  stillHere: (gone, others) => `${gone.join(',')} left, ${others.join(',')} stay`,
  taken: () => 'taken',
  nothing: () => 'nothing',
  trial: (person) => `trial ${person}`,
  other: () => 'other',
}

const make = (on: ReturnType<typeof drizzle>) =>
  defineTelegramLink({
    db: on,
    bot: () => ({ token, name: 'my_portal_bot', site: 'https://example.test/' }),
    async save(tx, person, chat) {
      saves.push([person, chat])
      await beforeSave?.()
      return tx.update(users).set({ telegramId: chat }).where(eq(users.id, person))
    },
    words,
    changed(person) {
      signals.push(person)
    },
  })

let telegram: ReturnType<typeof make>
let app: H3

const reply = (request: BotRequest): BotReply => {
  const next = replies.shift()
  if (next) return next
  const { chat_id: chat } = request.body as { chat_id?: string }
  return ok({ message_id: 1, chat: { id: Number(chat), username: `user${String(chat)}`, first_name: 'Имя' } })
}

beforeAll(async () => {
  database = await openTestDatabase(151)
  await database.client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_telegram cascade;
    drop table if exists users;
    create table users (id text primary key, telegram_id text);
  `)
  await telegramSchema().run(database.client, () => {})
  const options = { max: 6, prepare: false, onnotice: () => {} }
  pool = postgres(database.url, options)
  secondPool = postgres(database.url, options)
  db = drizzle({ client: pool })
  otherDb = drizzle({ client: secondPool })
  defineSessionPlugin({
    async read(headers) {
      const id = /user=(?<id>[\w-]+)/u.exec(headers.get('cookie') ?? '')?.groups?.id
      const response = id === undefined ? null : { user: { id, permissions: [] }, session: { id: 's', token: 't' } }
      return { headers: new Headers(), response }
    },
  })()
})

afterAll(async () => {
  await Promise.all([pool.end(), secondPool.end(), database.client.end()])
})

beforeEach(async () => {
  await database.client`truncate nuxt_stack_telegram.links, nuxt_stack_telegram.invites, nuxt_stack_telegram.updates, nuxt_stack_telegram.marks, users`
  token = TOKEN
  signals = []
  saves = []
  beforeSave = undefined
  replies = []
  output = []
  consoleSpies = (['info', 'warn', 'error', 'log'] as const).map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(`${method} ${args.map((argument) => Bun.inspect(argument)).join(' ')}`)
    }),
  )
  api = startBotApi(reply)
  redirect = redirectBotApi(api.origin)
  telegram = make(db)
  app = new H3({ silent: true })
  for (const [method, path, name] of ROUTES) app.on(method, `/api/telegram/link${path}`, telegram.routes[name])
})

afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore()
  redirect.mockRestore()
  api.stop()
})

const addPeople = (...ids: string[]) => db.insert(users).values(ids.map((id) => ({ id })))

/** The words sent, with their chats. */
const sent = (): string[] =>
  api.requests.map(({ body }) => {
    const { chat_id: chat, text: said } = body as { chat_id: string; text: string }
    return `${chat} ${said}`
  })

const columns = async (): Promise<Record<string, string | null>> =>
  Object.fromEntries((await db.select().from(users)).map((row) => [row.id, row.telegramId]))

const linked = async (): Promise<string[]> => {
  const rows =
    await database.client`select person || ' ' || chat as line from nuxt_stack_telegram.links order by person`
  return rows.map(({ line }) => line as string)
}

let updateId = 500
const chatOf = (chat: number) => ({ id: chat, type: 'private', username: `user${String(chat)}`, first_name: 'Имя' })
const message = (chat: number, said: string, id = (updateId += 1)) => ({
  update_id: id,
  message: { message_id: 1, text: said, chat: chatOf(chat) },
})
const member = (chat: number, status: string, id = (updateId += 1)) => ({
  update_id: id,
  my_chat_member: { chat: chatOf(chat), new_chat_member: { status } },
})

/** The text a press of «Старт» sends for a new link of the person. */
async function invite(person: string): Promise<string> {
  const response = await app.request('/api/telegram/link/invite', {
    method: 'POST',
    headers: { cookie: `user=${person}` },
  })
  expect(response.status).toBe(200)
  const { url, expiresAt } = (await response.json()) as { url: string; expiresAt: string }
  const minutes = (Date.parse(expiresAt) - Date.now()) / 60_000
  expect([url.startsWith('https://t.me/my_portal_bot?start=link_'), minutes > 14, minutes <= 15.1]).toEqual([
    true,
    true,
    true,
  ])
  return `/start ${new URL(url).searchParams.get('start')!}`
}

async function connect(person: string, chat: number): Promise<void> {
  expect(await telegram.handle(message(chat, await invite(person)))).toBe(true)
}

/* Until another transaction waits for a row this one holds. */
const blocked = () =>
  until('the other transaction waiting', async () => {
    const [row] = await database.client`
      select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
    return row ? true : undefined
  })

describe('the migrator step', () => {
  test('installs once, and the pods’ role gets rows only', async () => {
    const role = 'telegram_app_151'
    const [found] = await database.client`select 1 from pg_roles where rolname = ${role}`
    if (!found) await database.client`create role ${database.client(role)}`
    const logged: string[] = []

    await telegramSchema({ appRole: role }).run(database.client, (line) => logged.push(line))

    const [rights] = await database.client`
      select has_table_privilege(${role}, 'nuxt_stack_telegram.links', 'update') as rows,
        has_table_privilege(${role}, 'nuxt_stack_telegram.invites', 'truncate') as truncate,
        has_schema_privilege(${role}, 'nuxt_stack_telegram', 'create') as create`
    expect([logged, rights]).toEqual([[], { rows: true, truncate: false, create: false }])
  })
})

describe('«Старт»', () => {
  test('a link connects the chat once, writes the project’s column and says hello', async () => {
    await addPeople('anna')
    const start = await invite('anna')

    expect(await telegram.handle(message(11, start))).toBe(true)

    expect([await columns(), await linked()]).toEqual([{ anna: '11' }, ['anna 11']])
    expect(sent()).toEqual(['11 hello anna'])
    expect(signals).toContain('anna')
    const state = await telegram.read('anna')
    expect(state).toMatchObject({ state: 'on', account: '@user11' })
    expect(Date.now() - Date.parse(state.deliveredAt!)).toBeLessThan(10_000)
    /* Used: the same link pressed again tells to whom the chat is connected. */
    expect(await telegram.handle(message(11, start))).toBe(true)
    expect(await telegram.handle(message(12, start))).toBe(true)
    expect(sent().slice(1)).toEqual(['11 expired anna', '12 expired'])
  })

  test('a link lives fifteen minutes, and a new one ends the former', async () => {
    await addPeople('anna')
    const first = await invite('anna')
    const second = await invite('anna')

    await telegram.handle(message(11, first))
    expect(await linked()).toEqual([])
    await database.client`update nuxt_stack_telegram.invites set expires_at = now() - interval '1 second'`
    await telegram.handle(message(11, second))

    expect([await linked(), sent()]).toEqual([[], ['11 expired', '11 expired']])
    const [row] = await database.client`select token from nuxt_stack_telegram.invites`
    /* Only the hash is kept. */
    expect(second).not.toContain(row!.token as string)
  })

  test('one chat serves several logins, a login has one chat', async () => {
    await addPeople('anna', 'boris')
    await connect('anna', 11)
    await connect('boris', 11)
    await connect('anna', 12)

    expect([await columns(), await linked()]).toEqual([{ anna: '12', boris: '11' }, ['anna 12', 'boris 11']])
  })

  test('a person the project no longer has is not connected, and the link is used up', async () => {
    const start = await invite('ghost')

    expect(await telegram.handle(message(11, start))).toBe(true)

    const [row] = await database.client`select count(*)::int as n from nuxt_stack_telegram.invites`
    expect([await linked(), row!.n, sent()]).toEqual([[], 0, ['11 expired']])
  })

  test('two presses at once connect once', async () => {
    await addPeople('anna')
    const start = await invite('anna')
    let second: Promise<boolean> | undefined
    beforeSave = async () => {
      beforeSave = undefined
      second = make(otherDb).handle(message(11, start))
      await blocked()
    }

    expect([await telegram.handle(message(11, start)), await second]).toEqual([true, true])

    expect(saves).toEqual([['anna', '11']])
    expect(sent().toSorted()).toEqual(['11 expired anna', '11 hello anna'])
  })

  test('one update brought to two pods at once is acted on once', async () => {
    await addPeople('anna')
    const update = message(11, await invite('anna'))
    let second: Promise<boolean> | undefined
    beforeSave = async () => {
      beforeSave = undefined
      second = make(otherDb).handle(update)
      await blocked()
    }

    expect([await telegram.handle(update), await second]).toEqual([true, true])
    expect(await telegram.handle(update)).toBe(true)

    expect([saves.length, sent()]).toEqual([1, ['11 hello anna']])
  })

  test('a link accepted while a new one is asked for: the person is connected and the new link works', async () => {
    await addPeople('anna')
    const first = await invite('anna')
    let second: Promise<string> | undefined
    beforeSave = async () => {
      beforeSave = undefined
      second = invite('anna')
      await blocked()
    }

    await telegram.handle(message(11, first))
    await telegram.handle(message(12, (await second)!))

    expect([await columns(), sent()]).toEqual([{ anna: '12' }, ['11 hello anna', '12 hello anna']])
  })

  test('a disconnection asked while a link is being accepted takes it too', async () => {
    await addPeople('anna')
    const update = message(11, await invite('anna'))
    let gone: Promise<unknown> | undefined
    beforeSave = async () => {
      beforeSave = undefined
      gone = make(otherDb).unlink('anna')
      await blocked()
    }

    await telegram.handle(update)
    await gone

    expect([await columns(), await linked()]).toEqual([{ anna: null }, []])
  })

  test('what Telegram says of a chat is kept, a character the database does not store aside', async () => {
    await addPeople('anna')
    const update = message(11, await invite('anna'))
    update.message.chat.username = ''
    update.message.chat.first_name = 'Ан\u0000на'

    expect(await telegram.handle(update)).toBe(true)

    const [row] = await database.client`select username, first_name from nuxt_stack_telegram.links`
    expect([row!.username, row!.first_name]).toEqual(['user11', 'Имя'])
  })

  test('a failure of the database is thrown without its values, and the update works when it comes again', async () => {
    await addPeople('anna')
    const update = message(11, await invite('anna'))
    await database.client`alter table nuxt_stack_telegram.links rename to links_gone`
    let failure: unknown
    try {
      failure = await telegram.handle(update).then(
        () => undefined,
        (error: unknown) => error,
      )
    } finally {
      await database.client`alter table nuxt_stack_telegram.links_gone rename to links`
    }

    expect((failure as Error).message).toBe('telegram: запрос к базе не выполнен (42P01)')
    expect(Bun.inspect(failure)).not.toContain('user11')
    expect(await telegram.handle(update)).toBe(true)
    expect(await linked()).toEqual(['anna 11'])
  })
})

test('the secret of the webhook is a contract with programs that make it by themselves', () => {
  expect(webhookSecret('1:token')).toBe('1e3998c96fd5373a7110c881e826c0952528e120bd97c1120aaa2535600db84b')
})

describe('the rest of what comes', () => {
  test('/stop disconnects every login of the chat, once', async () => {
    await addPeople('anna', 'boris', 'vera')
    await connect('anna', 11)
    await connect('boris', 11)
    await connect('vera', 12)
    const before = sent().length
    const stop = message(11, '/stop@my_portal_bot')
    signals = []

    expect([await telegram.handle(stop), await make(otherDb).handle(stop)]).toEqual([true, true])

    expect([await columns(), await linked()]).toEqual([{ anna: null, boris: null, vera: '12' }, ['vera 12']])
    expect(sent().slice(before)).toEqual(['11 goodbye anna,boris'])
    expect(signals.toSorted()).toEqual(['anna', 'boris'])
  })

  test('the bot stopped and started again is seen in the state', async () => {
    await addPeople('anna')
    await connect('anna', 11)
    signals = []
    const stopped = member(11, 'kicked')

    expect(await telegram.handle(stopped)).toBe(true)
    expect(await telegram.read('anna')).toMatchObject({ state: 'blocked' })
    expect(await telegram.handle(member(11, 'member'))).toBe(true)
    /* The first one, brought again after the second, changes nothing. */
    expect(await telegram.handle(stopped)).toBe(true)

    expect([(await telegram.read('anna')).state, signals]).toEqual(['on', ['anna', 'anna']])
  })

  test('what is not of the link is left to the project’s own webhook, and leaves no mark', async () => {
    await addPeople('anna')
    await connect('anna', 11)
    const before = sent().length
    const group = { update_id: 9, message: { text: '/stop', chat: { id: 11, type: 'group' } } }
    const others = [
      message(11, 'здравствуйте'),
      message(11, '/start'),
      message(11, '/start order_42'),
      message(12, '/stop'),
      member(12, 'kicked'),
      member(11, 'restricted'),
      group,
      { update_id: 10, callback_query: { id: '1' } },
      { update_id: 'x', message: { text: '/stop', chat: chatOf(11) } },
      undefined,
      'text',
    ]

    for (const update of [...others, ...others]) expect(await telegram.handle(update)).toBe(false)

    const [marks] = await database.client`select count(*)::int as n from nuxt_stack_telegram.updates`
    expect([sent().length, await linked(), marks!.n]).toEqual([before, ['anna 11'], 1])
  })

  test('marks of updates older than a day or two go', async () => {
    await database.client`insert into nuxt_stack_telegram.updates (id, received_at) values (1, now() - interval '3 days')`
    await telegram.handle(member(11, 'kicked'))
    await addPeople('anna')
    await connect('anna', 11)

    const rows = await database.client`select id::int from nuxt_stack_telegram.updates`
    expect(rows.map(({ id }) => id)).not.toContain(1)
  })
})

describe('sending', () => {
  test('one message a chat, and the outcome of each person', async () => {
    await addPeople('anna', 'boris', 'vera', 'gleb')
    await telegram.link('anna', '11')
    await telegram.link('boris', 11)
    await telegram.link('vera', 12)

    const outcomes = await telegram.send(['anna', 'boris', 'vera', 'gleb', 'anna'], '<b>Новость</b>')

    expect(outcomes).toEqual({ anna: 'sent', boris: 'sent', vera: 'sent', gleb: 'none' })
    expect(sent().toSorted()).toEqual(['11 <b>Новость</b>', '12 <b>Новость</b>'])
    expect(api.requests[0]!.body).toMatchObject({ parse_mode: 'HTML', link_preview_options: { is_disabled: true } })
    expect(await telegram.send('gleb', 'x')).toBe('none')
  })

  test('a stopped bot is noted, and taken back at the next delivery', async () => {
    await addPeople('anna', 'boris')
    await telegram.link('anna', 11)
    await telegram.link('boris', 12)
    signals = []
    replies = [
      json(403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }),
      json(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' }),
    ]

    expect(await telegram.send('anna', 'x')).toBe('blocked')
    expect(await telegram.send('boris', 'x')).toBe('blocked')
    expect((await telegram.read('anna')).state).toBe('blocked')
    expect(await telegram.send('anna', 'x')).toBe('sent')

    expect(await telegram.read('anna')).toMatchObject({ state: 'on', account: '@user11' })
    expect(signals).toEqual(['anna', 'boris', 'anna'])
    /* Nothing new: no signal. */
    await telegram.send('anna', 'x')
    expect(signals).toHaveLength(3)
  })

  test('what became of a message the project has sent by itself is told, and keeps the name of the chat', async () => {
    await addPeople('anna')
    await telegram.link('anna', 11)
    signals = []
    await telegram.note('anna', 'sent')
    const { deliveredAt } = await telegram.read('anna')
    expect(deliveredAt).toBeString()
    await telegram.send('anna', 'x')
    await telegram.note('anna', 'blocked')
    expect(await telegram.read('anna')).toMatchObject({ state: 'blocked', account: '@user11' })
    await telegram.note('anna', 'sent')
    expect(await telegram.read('anna')).toMatchObject({ state: 'on', account: '@user11' })
    /* A person without a chat is nobody's business. */
    await telegram.note('nobody', 'sent')
    expect(signals).toEqual(['anna', 'anna', 'anna'])
  })

  test('Telegram’s «too many requests» is waited out when it is short', async () => {
    await addPeople('anna')
    await telegram.link('anna', 11)
    const tooMany = (seconds: number) =>
      json(429, { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: seconds } })

    replies = [tooMany(1)]
    const started = Date.now()
    expect(await telegram.send('anna', 'x')).toBe('sent')
    expect([Date.now() - started >= 1_000, api.requests.length]).toEqual([true, 2])

    replies = [tooMany(60)]
    expect(await telegram.send('anna', 'x')).toBe('failed')
    expect(api.requests).toHaveLength(3)
  })

  test('a refused token is loud once, and neither it nor the words get into the log', async () => {
    await addPeople('anna')
    await telegram.link('anna', 11)
    const refused = json(401, { ok: false, error_code: 401, description: 'Unauthorized' })
    replies = [refused, refused, json(500, { ok: false, error_code: 500, description: 'Internal' })]

    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await telegram.send('anna', 'secret words of a person')).toBe('failed')
    }

    expect(output.filter((line) => line.startsWith('error'))).toHaveLength(1)
    expect(output.join('\n')).not.toMatch(/secret words|1234567890/u)
  })

  test('without a bot nothing is sent', async () => {
    await addPeople('anna')
    await telegram.link('anna', 11)
    token = ''

    expect(await telegram.send('anna', 'x')).toBe('none')
    expect(await telegram.send(['anna'], 'x')).toEqual({ anna: 'none' })
    await telegram.handle(message(11, '/stop'))
    await telegram.register()

    expect(api.requests).toEqual([])
  })

  test('a message that arrived is `sent` though that cannot be written down', async () => {
    await addPeople('anna')
    await telegram.link('anna', 11)
    await database.client.unsafe(`
      create or replace function refuse_writes() returns trigger language plpgsql as 'begin raise exception ''no''; end';
      create trigger refuse before update on nuxt_stack_telegram.links for each row execute function refuse_writes();
    `)
    try {
      expect(await telegram.send('anna', 'x')).toBe('sent')
    } finally {
      await database.client`drop trigger refuse on nuxt_stack_telegram.links`
    }
  })

  test('a live signal or words of the project that fail do not fail the write', async () => {
    await addPeople('anna')
    const deaf = defineTelegramLink({
      db,
      bot: () => ({ token: TOKEN, name: 'my_portal_bot' }),
      words: {
        hello: () => {
          throw new Error('no words')
        },
      },
      changed: () => {
        throw new Error('nobody listens')
      },
    })

    await expect(deaf.link('anna', 11)).resolves.toBeUndefined()
    expect(await deaf.handle(message(11, await invite('anna')))).toBe(true)

    expect([await linked(), sent()]).toEqual([['anna 11'], []])
  })

  test('a failure of the database is an outcome, not a throw', async () => {
    await database.client`alter table nuxt_stack_telegram.links rename to links_gone`
    try {
      expect(await telegram.send('anna', 'x')).toBe('failed')
      expect(await telegram.send(['anna', 'boris'], 'x')).toEqual({ anna: 'failed', boris: 'failed' })
    } finally {
      await database.client`alter table nuxt_stack_telegram.links_gone rename to links`
    }
  })
})

describe('the project’s own code', () => {
  test('a number typed by hand is not proven until a message reaches the chat', async () => {
    await addPeople('anna')

    await telegram.link('anna', ' 11 ')

    expect([await columns(), await telegram.read('anna'), signals]).toEqual([{ anna: '11' }, { state: 'on' }, ['anna']])
    await telegram.send('anna', 'x')
    const proven = await telegram.read('anna')
    expect(proven.deliveredAt).toBeDefined()
    /* The same number again keeps what is known; another one starts anew. */
    await telegram.link('anna', 11)
    expect(await telegram.read('anna')).toEqual(proven)
    await telegram.link('anna', 12)
    expect(await telegram.read('anna')).toEqual({ state: 'on' })
  })

  test('what is no number, and a person who is gone, are refused and nothing is kept', async () => {
    await addPeople('anna')

    for (const chat of ['@anna', '', '0', '1.5', '12345678901234567890']) {
      await expect(telegram.link('anna', chat)).rejects.toMatchObject({ status: 400 })
    }
    await expect(telegram.link('ghost', 11)).rejects.toMatchObject({ status: 404 })

    expect(await linked()).toEqual([])
  })

  test('disconnecting clears the column and ends a pending link', async () => {
    await addPeople('anna')
    await connect('anna', 11)
    const pending = await invite('anna')
    signals = []

    expect(await telegram.unlink('anna')).toBe('11')
    expect(await telegram.unlink('anna')).toBeUndefined()

    expect([await columns(), await linked(), signals]).toEqual([{ anna: null }, [], ['anna']])
    expect(saves.filter(([, chat]) => chat === null)).toHaveLength(1)
    await telegram.handle(message(11, pending))
    expect(await linked()).toEqual([])
  })

  test('a deleted person leaves nothing, and `save` is not called', async () => {
    await addPeople('anna')
    await connect('anna', 11)
    const pending = await invite('anna')
    saves = []

    await db.transaction(async (tx) => {
      await telegram.forget('anna', tx)
      await tx.delete(users).where(eq(users.id, 'anna'))
    })

    await telegram.handle(message(11, pending))
    expect([await linked(), saves]).toEqual([[], []])
  })

  test('of two logins of one person the chat a message reached stays, of two alike the later', async () => {
    await addPeople('a', 'b', 'c', 'd', 'e', 'f', 'g')
    /* A project that keeps one chat on one row: the column left behind is cleared before the other is written. */
    await database.client`create unique index users_chat on users (telegram_id)`
    const moved = async (from: string, to: string) => {
      await telegram.move(from, to)
      const column = await columns()
      return [column[from], column[to]]
    }
    try {
      /* Only one of them has ever got a message. */
      await telegram.link('a', 1)
      await telegram.send('a', 'x')
      await telegram.link('b', 2)
      expect(await moved('a', 'b')).toEqual([null, '1'])
      await telegram.link('c', 3)
      await telegram.send('c', 'x')
      await telegram.link('d', 4)
      expect(await moved('d', 'c')).toEqual([null, '3'])

      /* Neither: the later word. */
      await telegram.link('e', 5)
      await telegram.link('f', 6)
      expect(await moved('f', 'e')).toEqual([null, '6'])

      /* The one left behind may be deleted already; one without a chat changes nothing. */
      await db.delete(users).where(eq(users.id, 'e'))
      await telegram.move('e', 'g')
      await telegram.move('g', 'g')
      await telegram.move('a', 'g')
      expect((await columns()).g).toBe('6')
      expect((await telegram.read('b')).deliveredAt).toBeDefined()

      await expect(telegram.move('g', 'ghost')).rejects.toMatchObject({ status: 404 })
    } finally {
      await database.client`drop index users_chat`
    }
    expect(await linked()).toEqual(['b 1', 'c 3', 'g 6'])
  })

  test('a login disconnected while it is being merged is not brought back', async () => {
    await addPeople('a', 'b')
    await telegram.link('a', 1)
    await telegram.link('b', 2)
    await database.client`update nuxt_stack_telegram.links set linked_at = now() + interval '1 minute' where person = 'a'`
    let merge: Promise<void> | undefined
    beforeSave = async () => {
      beforeSave = undefined
      merge = make(otherDb).move('a', 'b')
      await blocked()
    }

    await telegram.unlink('a')
    await merge

    expect([await columns(), await linked()]).toEqual([{ a: null, b: '2' }, ['b 2']])
  })

  test('the webhook is told again after a failure, and not after a refusal', async () => {
    replies = [json(500, { ok: false, error_code: 500, description: 'Internal' }), ok(true)]
    await telegram.register()

    expect(api.requests.map(({ path }) => path.split('/').at(-1))).toEqual(['setWebhook', 'setWebhook'])
    expect(api.requests[1]!.body).toEqual({
      url: 'https://example.test/api/telegram/link/webhook',
      secret_token: expect.stringMatching(/^[\da-f]{64}$/u),
      allowed_updates: ['message', 'my_chat_member'],
    })
    expect(output.filter((line) => line.startsWith('error'))).toEqual([])

    replies = [json(401, { ok: false, error_code: 401, description: 'Unauthorized' })]
    await telegram.register()

    expect(api.requests).toHaveLength(3)
    expect(output.filter((line) => line.startsWith('error'))).toHaveLength(1)
  })
})

/** The update as the webhook of the package gets it. */
async function webhook(update: unknown): Promise<number> {
  await telegram.register()
  const { secret_token: secret } = api.requests.findLast(({ path }) => path.endsWith('/setWebhook'))!.body as {
    secret_token: string
  }
  const response = await app.request('/api/telegram/link/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify(update),
  })
  return response.status
}

/** What the bot has said, the calls about the webhook aside. */
const said = () => sent().filter((line) => !line.startsWith('undefined'))

/* A project's transaction and a write of the package's own on one person, in either order of their locks. */
describe('beside a transaction of the project', () => {
  /** The package's write, holding its rows of the link, reaches the person's row once the project's transaction waits for those. */
  async function against(ownWrite: () => Promise<unknown>): Promise<PromiseSettledResult<unknown>[]> {
    const rowHeld = Promise.withResolvers<void>()
    const ownHolds = Promise.withResolvers<void>()
    const project = db.transaction(async (tx) => {
      await tx.update(users).set({ telegramId: null }).where(eq(users.id, 'anna'))
      rowHeld.resolve()
      await ownHolds.promise
      await telegram.link('anna', 22, tx)
    })
    await rowHeld.promise
    beforeSave = async () => {
      beforeSave = undefined
      ownHolds.resolve()
      await blocked()
    }
    return Promise.allSettled([project, ownWrite()])
  }

  test('one that holds the person’s row is not ended by a disconnection of the package’s own', async () => {
    await addPeople('anna')
    await connect('anna', 11)

    const outcomes = await against(() => make(otherDb).unlink('anna'))

    expect(outcomes.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled'])
    expect([await columns(), await linked()]).toEqual([{ anna: null }, []])
  })

  test('nor by a press of «Старт»', async () => {
    await addPeople('anna')
    const update = message(11, await invite('anna'))

    const outcomes = await against(() => make(otherDb).handle(update))

    expect(outcomes.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled'])
    expect([await columns(), await linked()]).toEqual([{ anna: '22' }, ['anna 22']])
  })

  test('the other order, the link first and the row after, is waited out', async () => {
    await addPeople('anna')
    await connect('anna', 11)
    let own: Promise<unknown> | undefined

    await db.transaction(async (tx) => {
      await telegram.link('anna', 22, tx)
      own = make(otherDb).unlink('anna')
      await blocked()
      await tx.update(users).set({ telegramId: '22' }).where(eq(users.id, 'anna'))
    })
    await own

    expect([await columns(), await linked()]).toEqual([{ anna: null }, []])
  })

  test('a message sent inside one that has just changed the link does not hang it', async () => {
    await addPeople('anna')
    await connect('anna', 11)

    const outcome = await db.transaction(async (tx) => {
      await telegram.unlink('anna', tx)
      return Promise.race([telegram.send('anna', 'x'), Bun.sleep(5_000).then(() => 'hung')])
    })

    expect(outcome).toBe('sent')
  })
})

describe('what the review found', () => {
  test('a chat the project keeps on one row only is refused to a second login in words, and its link is used up', async () => {
    await addPeople('anna', 'boris')
    await database.client`create unique index users_chat on users (telegram_id)`
    try {
      await connect('anna', 11)
      const update = message(11, await invite('boris'))

      expect(await webhook(update)).toBe(200)

      const [row] = await database.client`select count(*)::int as n from nuxt_stack_telegram.invites`
      expect([await linked(), row!.n, said().at(-1)]).toEqual([['anna 11'], 0, '11 taken'])
      await expect(telegram.link('boris', 11)).rejects.toMatchObject({ status: 409 })
    } finally {
      await database.client`drop index users_chat`
    }
  })

  test('of two chats a working one beats a stopped one', async () => {
    await addPeople('a', 'b', 'c', 'd')
    const stopped = async (person: string, chat: number) => {
      await telegram.link(person, chat)
      await telegram.send(person, 'x')
      await telegram.handle(member(chat, 'kicked'))
    }
    await telegram.link('a', 1)
    await telegram.send('a', 'x')
    await stopped('b', 2)
    await telegram.move('b', 'a')
    await telegram.link('c', 3)
    await telegram.send('c', 'x')
    await stopped('d', 4)
    await telegram.move('c', 'd')

    expect(await linked()).toEqual(['a 1', 'd 3'])
  })

  test('of two chats connected at one moment the receiving login keeps its own', async () => {
    await addPeople('a', 'b')
    await database.client`
      insert into nuxt_stack_telegram.links (person, chat, linked_at) values ('b', '2', '2026-01-01'), ('a', '1', '2026-01-01')`

    await telegram.move('a', 'b')

    expect(await linked()).toEqual(['b 2'])
  })

  test('a merge and a press of «Старт» by the receiving login go one after another', async () => {
    await addPeople('anna', 'boris')
    await connect('anna', 11)
    const update = message(12, await invite('boris'))
    let merge: Promise<void> | undefined
    beforeSave = async () => {
      beforeSave = undefined
      merge = make(otherDb).move('anna', 'boris')
      await blocked()
    }

    await telegram.handle(update)
    await merge

    const column = await columns()
    expect([column.anna, (await linked()).length]).toEqual([null, 1])
    expect(await linked()).toEqual([`boris ${column.boris!}`])
  })

  test('a link that is dead is told to be dead, also in a chat that serves another login', async () => {
    await addPeople('anna', 'boris')
    await connect('anna', 11)
    const start = await invite('boris')
    await database.client`update nuxt_stack_telegram.invites set expires_at = now() - interval '1 second'`

    await telegram.handle(message(11, start))
    await webhook(message(11, '/start of_the_former_kind'))

    expect(said().slice(-2)).toEqual(['11 expired anna', '11 expired anna'])
  })

  test('a disconnection says goodbye only when the chat serves nobody any more', async () => {
    await addPeople('anna', 'boris')
    await connect('anna', 11)
    await connect('boris', 11)
    const disconnect = async (person: string) => {
      const before = api.requests.length
      await app.request('/api/telegram/link', { method: 'DELETE', headers: { cookie: `user=${person}` } })
      await api.received(before + 1)
    }

    await disconnect('anna')
    await disconnect('boris')

    expect(said().slice(-2)).toEqual(['11 anna left, boris stay', '11 goodbye boris'])
  })

  test('a stopped bot stays known when the same number is written again', async () => {
    await addPeople('anna')
    await telegram.link('anna', 11)
    await telegram.handle(member(11, 'kicked'))

    await telegram.link('anna', 11)

    expect((await telegram.read('anna')).state).toBe('blocked')
    await telegram.link('anna', 12)
    expect((await telegram.read('anna')).state).toBe('on')
  })

  test('a bare /start whose answer failed is answered when it comes again', async () => {
    await addPeople('anna')
    await connect('anna', 11)
    const update = message(11, '/start')
    await database.client`alter table nuxt_stack_telegram.links rename to links_gone`
    try {
      expect(await webhook(update)).toBe(500)
    } finally {
      await database.client`alter table nuxt_stack_telegram.links_gone rename to links`
    }

    expect(await webhook(update)).toBe(200)
    expect(said().at(-1)).toBe('11 connected anna')
  })

  test('the chats of a portal’s own column are moved once, and brought to it once more after the pods of before are gone', async () => {
    await addPeople('anna', 'boris', 'vera', 'gleb', 'dina')
    const column = (person: string, chat: string | null) =>
      database.client`update users set telegram_id = ${chat} where id = ${person}`
    await column('anna', '1')
    await column('boris', '2')
    await column('vera', '3')
    await column('gleb', '@gleb')
    const from = 'select id as person, telegram_id as chat from users'
    const migrate = () => telegramSchema({ from }).run(database.client, () => {})

    await migrate()
    expect(await linked()).toEqual(['anna 1', 'boris 2', 'vera 3'])

    /* The pods of before still serve and write only the column: a disconnection, a new chat, a change. */
    await column('boris', null)
    await column('dina', '5')
    await column('vera', '33')
    /* A retry of the same rollout: nobody with the new code has served yet. */
    await migrate()
    expect(await linked()).toEqual(['anna 1', 'boris 2', 'vera 3'])

    await telegram.served()
    await migrate()
    expect(await linked()).toEqual(['anna 1', 'dina 5', 'vera 33'])

    /* From then on the column is the portal's alone: nothing is brought back. */
    await telegram.unlink('anna')
    await column('anna', '1')
    await telegram.served()
    await migrate()
    expect(await linked()).toEqual(['dina 5', 'vera 33'])
  })
})

describe('the words of the row', () => {
  const now = new Date(2026, 11, 27, 20, 0)
  const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString()

  test('when a message last arrived, as people say it', () => {
    const arrived = (deliveredAt: string) => lastWords({ state: 'on', deliveredAt }, now)

    expect(arrived(at(2026, 11, 27, 18, 40))).toBe('Последнее сообщение дошло сегодня в 18:40')
    expect(arrived(at(2026, 11, 26, 9, 5))).toBe('Последнее сообщение дошло вчера в 09:05')
    expect(arrived(at(2026, 11, 3, 0, 0))).toBe('Последнее сообщение дошло 3 декабря в 00:00')
    expect(lastWords({ state: 'blocked' }, now)).toBe('Ещё ни одно сообщение не дошло')
    expect(lastWords({ state: 'off' }, now)).toBeUndefined()
  })
})
