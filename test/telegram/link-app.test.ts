import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { OWN_VISIT } from '../../src/people/visit.ts'
import { telegramSchema } from '../../src/telegram/link/migrate.ts'
import type { TelegramInvite, TelegramLinkState, TelegramTrial } from '../../src/telegram/link/types.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { type BotReply, type BotRequest, type FakeBotApi, json, ok, startBotApi } from './fake-bot-api.ts'

/* A consumer's production build, its server, real Postgres, a fake Bot API on TCP and both engines: the roads of a person from the row of
   the profile to the chat and back. */

setDefaultTimeout(120_000)

const TOKEN = ['1234567890', `AAH${'q7_-'.repeat(8)}`].join(':')
const REFUSED = ['2345678901', `AAH${'z9_-'.repeat(8)}`].join(':')
const SITE = 'https://example.test'
/* The chat whose person has stopped the bot. */
const STOPPED = 666

let database: TestDatabase
let api: FakeBotApi
let dir: string
let server: RunningServer
let secret: string

const pods: RunningServer[] = []

const methodOf = ({ path }: BotRequest): string => path.split('/').at(-1)!

const botReply = (request: BotRequest): BotReply => {
  if (request.path.startsWith(`/bot${REFUSED}/`)) {
    return json(401, { ok: false, error_code: 401, description: 'Unauthorized' })
  }
  if (methodOf(request) !== 'sendMessage') return ok(true)
  const chat = Number((request.body as { chat_id: string }).chat_id)
  if (chat === STOPPED) return json(403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked' })
  return ok({ message_id: 1, chat: { id: chat, username: `user${String(chat)}`, first_name: 'Имя' } })
}

/* `stand`: a server of a test stand, which tells Telegram nothing; `cluster`: a pod of a rollout; `quiet`: one that does not take the
   webhook. */
const STAND = { NUXT_TEST_MODE: '1', SENTRY_DISABLED: '1' }
const CLUSTER = { SENTRY_DISABLED: '0' }
const QUIET = { ...CLUSTER, BOT_SITE: '' }

async function start(env: Record<string, string>): Promise<RunningServer> {
  const pod = await startServer(dir, {
    POSTGRES_URL: database.url,
    FAKE_BOT_API: api.origin,
    BOT_TOKEN: TOKEN,
    BOT_SITE: SITE,
    ...env,
  })
  pods.push(pod)
  return pod
}

const webhooksSet = () => api.requests.filter((request) => methodOf(request) === 'setWebhook')

/** The words the bot sent, with their chats. */
const sent = (): string[] =>
  api.requests
    .filter((request) => methodOf(request) === 'sendMessage')
    .map(({ body }) => {
      const { chat_id: chat, text } = body as { chat_id: string; text: string }
      return `${chat} ${text}`
    })

const columnOf = async (person: string): Promise<string | null> => {
  const [row] = await database.client`select telegram_id from users where id = ${person}`
  return row!.telegram_id as string | null
}

beforeAll(async () => {
  database = await openTestDatabase(152)
  const { client } = database
  await client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_telegram cascade;
    drop table if exists users, signals;
    create table users (id text primary key, telegram_id text);
    create table signals (person text not null);
  `)
  await telegramSchema().run(client, () => {})
  api = startBotApi(botReply)
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['@tanstack', 'drizzle-orm', 'postgres'],
  })
  await buildFixture(dir, {})
  server = await start(QUIET)
}, 600_000)

afterAll(async () => {
  for (const pod of pods) pod.kill('SIGKILL')
  await Promise.all(pods.map((pod) => pod.exited))
  api?.stop()
  await Promise.all([database?.client.end(), dir && removeFixture(dir)])
})

beforeEach(async () => {
  const { client } = database
  await client`truncate nuxt_stack_telegram.links, nuxt_stack_telegram.invites, nuxt_stack_telegram.updates, nuxt_stack_telegram.marks, users, signals`
  await client`insert into users (id) values ('anna'), ('boris')`
  api.requests.length = 0
})

const call = (person: string | undefined, method: string, path: string, init: RequestInit = {}, pod = server) =>
  fetch(`${pod.origin}/api/telegram/link${path}`, {
    ...init,
    method,
    headers: {
      ...(person !== undefined && { cookie: `user=${person}` }),
      ...(init.headers as Record<string, string> | undefined),
    },
  })

const stateOf = async (person: string, pod = server): Promise<TelegramLinkState> => {
  const response = await call(person, 'GET', '', {}, pod)
  expect(response.status).toBe(200)
  return response.json() as Promise<TelegramLinkState>
}

const refusalOf = async (response: Response): Promise<[number, string]> => {
  const { message } = (await response.json()) as { message: string }
  return [response.status, message]
}

const bot = (update: unknown, pod = server, given = secret) =>
  call(
    undefined,
    'POST',
    '/webhook',
    {
      body: typeof update === 'string' ? update : JSON.stringify(update),
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': given },
    },
    pod,
  )

let updateId = 900
const chatOf = (chat: number) => ({ id: chat, type: 'private', username: `user${String(chat)}`, first_name: 'Имя' })
const message = (chat: number, text: string) => ({
  update_id: (updateId += 1),
  message: { message_id: 1, text, chat: chatOf(chat) },
})
const member = (chat: number, status: string) => ({
  update_id: (updateId += 1),
  my_chat_member: { chat: chatOf(chat), new_chat_member: { status } },
})

/** The press of «Старт» by a link the person has just asked for. */
async function startUpdate(person: string, chat: number, pod = server) {
  const response = await call(person, 'POST', '/invite', {}, pod)
  expect(response.status).toBe(200)
  const { url } = (await response.json()) as TelegramInvite
  return message(chat, `/start ${new URL(url).searchParams.get('start')!}`)
}

async function connect(person: string, chat: number): Promise<void> {
  expect((await bot(await startUpdate(person, chat))).status).toBe(200)
}

const linkedCount = async (): Promise<number> => {
  const [row] = await database.client`select count(*)::int as n from nuxt_stack_telegram.links`
  return row!.n as number
}

describe('the webhook of the bot', () => {
  test('a lane tells Telegram nothing, a pod of a rollout tells it once, and two say the same', async () => {
    const stand = await start(STAND)
    /* Past the moment a deployed pod would tell: nothing to wait for, in its own process. */
    await Bun.sleep(2_500)
    expect(webhooksSet()).toEqual([])
    stand.kill('SIGKILL')

    const first = await start(CLUSTER)
    const second = await start(CLUSTER)
    await until('two calls', async () => (webhooksSet().length >= 2 ? true : undefined))
    /* Once a start: whatever else came would have come at once. */
    await Bun.sleep(500)

    const [one, two] = webhooksSet().map(({ body }) => body)
    expect(webhooksSet()).toHaveLength(2)
    expect(two).toEqual(one)
    expect(one).toEqual({
      url: `${SITE}/api/telegram/link/webhook`,
      secret_token: expect.stringMatching(/^[\da-f]{64}$/u),
      allowed_updates: ['message', 'my_chat_member'],
    })
    secret = (one as { secret_token: string }).secret_token
    first.kill('SIGKILL')
    second.kill('SIGKILL')
  })

  test('a pod that is not ready yet tells Telegram nothing, one without a readiness route tells it once started', async () => {
    const gate = join(dir, 'ready')
    const starting = await start({ ...CLUSTER, READY_FILE: gate })
    /* Longer than a ready pod takes: what it has not said by now it holds back. */
    await Bun.sleep(2_500)
    expect(webhooksSet()).toEqual([])

    await Bun.write(gate, '')
    await until('the webhook of the ready pod', async () => (webhooksSet().length === 1 ? true : undefined))
    starting.kill('SIGKILL')

    const bare = await start({ ...CLUSTER, NO_READINESS: '1' })
    await until('the webhook of the pod without readiness', async () => (webhooksSet().length === 2 ? true : undefined))
    bare.kill('SIGKILL')
    const marks = await database.client`select what from nuxt_stack_telegram.marks`
    expect(marks.map(({ what }) => what as string)).toEqual(['served'])
  })

  test('only Telegram, by its secret, is heard', async () => {
    await connect('anna', 11)
    api.requests.length = 0
    const stop = message(11, '/stop')

    const statuses = await Promise.all([
      bot(stop, server, ''),
      bot(stop, server, `${secret.slice(0, -1)}0`),
      call(undefined, 'POST', '/webhook', { body: JSON.stringify(stop) }),
      call('anna', 'POST', '/webhook', { body: JSON.stringify(stop) }),
    ])

    expect(statuses.map(({ status }) => status)).toEqual([401, 401, 401, 401])
    expect([await linkedCount(), sent()]).toEqual([1, []])
  })

  test('a stranger gets one polite line, and whatever comes is answered 200', async () => {
    const statuses: number[] = []
    for (const update of [
      message(12, '/start'),
      message(12, 'привет'),
      message(12, '/stop'),
      message(12, '/start link_never_made'),
      message(12, '/start order_42'),
      { update_id: (updateId += 1), message: { text: '/start', chat: { id: -100, type: 'group' } } },
      { update_id: (updateId += 1), edited_message: { text: '/start', chat: chatOf(12) } },
      'not json at all {',
      '"text"',
    ]) {
      statuses.push((await bot(update)).status)
    }

    expect(statuses).toEqual(statuses.map(() => 200))
    expect(sent().map((line) => line.replace(/\..*/su, ''))).toEqual([
      '12 Чтобы подключить Telegram, откройте свой профиль на портале и нажмите «Подключить»',
      '12 Я только присылаю сообщения портала и не читаю ответы',
      '12 Здесь ничего не подключено, отключать нечего',
      '12 Ссылка уже не действует',
      '12 Ссылка уже не действует',
    ])
    expect(await linkedCount()).toBe(0)
  })

  test('the same update brought twice, or to two pods at once, does nothing twice', async () => {
    const other = await start(QUIET)
    const update = await startUpdate('anna', 11)
    const bare = message(12, '/start')

    const answers = await Promise.all([bot(update), bot(update, other), bot(bare), bot(bare, other)])
    await bot(update, other)
    await bot(bare)

    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200])
    expect(
      sent()
        .toSorted((a, b) => a.localeCompare(b))
        .map((line) => line.split(' ')[0]),
    ).toEqual(['11', '12'])
    expect(await linkedCount()).toBe(1)
    other.kill('SIGKILL')
  })

  test('a failure of the database is a 500 that Telegram repeats, without the words of the query', async () => {
    const update = await startUpdate('anna', 11)
    const seen = server.output().length
    await database.client`alter table nuxt_stack_telegram.links rename to links_gone`
    try {
      expect((await bot(update)).status).toBe(500)
      expect((await call('anna', 'GET', '')).status).toBe(500)
    } finally {
      await database.client`alter table nuxt_stack_telegram.links_gone rename to links`
    }
    await server.printed(/telegram: запрос к базе не выполнен \(42P01\)/u)
    expect(server.output().slice(seen)).not.toMatch(/user11|link_[\w-]{22}/u)

    expect((await bot(update)).status).toBe(200)
    expect(sent()).toEqual(['11 Готово, anna: сообщения портала придут сюда.'])
  })
})

/* The very build that goes to production, with a real token in its environment. Its `fetch` is not the runtime's own here (fake-bot.ts), as
   one wrapped by tracing would not be: whatever it lets out arrives at the fake. */
describe('a production build that is not deployed writes to nobody', () => {
  test.each([
    ['tried out in a development copy', { KUBERNETES_SERVICE_HOST: '10.0.0.1', HOSTSTACK_DB_BASE: 'my_app' }],
    ['on a test stand', STAND],
    ['started from a test', { NODE_ENV: 'test' }],
  ])('%s', async (_name, env) => {
    const pod = await start(env)
    try {
      expect((await bot(await startUpdate('anna', 11, pod), pod)).status).toBe(200)
      expect([await linkedCount(), (await stateOf('anna', pod)).state]).toEqual([1, 'on'])
      expect((await bot(message(12, '/start'), pod)).status).toBe(200)
      /* As without a bot, and every time: the pause between two trials is not begun. */
      for (let press = 0; press < 2; press += 1) {
        expect(await refusalOf(await call('anna', 'POST', '/trial', {}, pod))).toEqual([
          409,
          'Telegram здесь не настроен',
        ])
      }
      const said = await fetch(`${pod.origin}/api/say?person=anna`, { method: 'POST' })
      expect(await said.json()).toEqual({
        chat: { status: 'skipped' },
        person: 'none',
        direct: 'NOT_DEPLOYED Telegram sendPhoto: не отправлено, сервер не развёрнут (isDeployed)',
        updates: 'NOT_DEPLOYED Telegram getUpdates: не отправлено, сервер не развёрнут (isDeployed)',
        read: 'done',
      })
      expect((await call('anna', 'DELETE', '', {}, pod)).status).toBe(200)
      /* Real time, in another process: a goodbye the answer has not waited for would come by now. */
      await Bun.sleep(300)

      expect(api.requests.map(methodOf)).toEqual(['getMe'])
      expect(pod.output().match(/сервер не развёрнут/gu)).toHaveLength(1)
    } finally {
      pod.kill('SIGKILL')
    }
  })

  test('the same build deployed writes', async () => {
    await connect('anna', 11)
    api.requests.length = 0

    const said = await fetch(`${server.origin}/api/say?person=anna`, { method: 'POST' })

    expect(await said.json()).toEqual({
      chat: { status: 'sent' },
      person: 'sent',
      direct: 'done',
      updates: 'done',
      read: 'done',
    })
    expect(api.requests.map(methodOf)).toEqual(['sendMessage', 'sendMessage', 'sendPhoto', 'getUpdates', 'getMe'])
  })
})

describe('the row of the profile', () => {
  test('a guest is refused on every route', async () => {
    const answers = await Promise.all(
      [
        ['GET', ''],
        ['POST', '/invite'],
        ['POST', '/trial'],
        ['DELETE', ''],
        ['POST', '/webhook'],
      ].map(async ([method, path]) => `${method!} ${path!} ${String((await call(undefined, method!, path!)).status)}`),
    )

    expect(answers).toEqual(['GET  401', 'POST /invite 401', 'POST /trial 401', 'DELETE  401', 'POST /webhook 401'])
  })

  test('connect, try and disconnect, as a person does', async () => {
    expect(await stateOf('anna')).toEqual({ state: 'off', bot: 'my_portal_bot' })
    expect(await refusalOf(await call('anna', 'POST', '/trial'))).toEqual([409, 'Telegram не подключён'])

    await connect('anna', 11)

    expect(await stateOf('anna')).toMatchObject({ state: 'on', account: '@user11', deliveredAt: expect.any(String) })
    expect(await columnOf('anna')).toBe('11')
    expect((await stateOf('boris')).state).toBe('off')

    const trial = await call('anna', 'POST', '/trial')
    expect([trial.status, await trial.json()]).toEqual([
      200,
      { text: 'Сообщение отправлено: посмотрите в Telegram', isOk: true },
    ])
    expect(sent().at(-1)).toBe('11 <b>Проверка связи</b>\n\nСообщения портала приходят сюда.')
    const [status, words] = await refusalOf(await call('anna', 'POST', '/trial'))
    expect([status, words.replace(/\d+/u, 'N')]).toEqual([429, 'Только что проверяли. Повторите через N с.'])
    await database.client`update nuxt_stack_telegram.links set tried_at = now() - interval '31 seconds'`
    expect((await call('anna', 'POST', '/trial')).status).toBe(200)

    const before = sent().length
    const gone = await call('anna', 'DELETE', '')
    expect([gone.status, await gone.json()]).toEqual([200, { state: 'off', bot: 'my_portal_bot' }])
    expect(await columnOf('anna')).toBeNull()
    await until('the goodbye', async () => (sent().length > before ? true : undefined))
    expect(sent().at(-1)).toBe('11 Отключено: сообщения портала сюда больше не приходят.')
    const [signals] = await database.client`select count(*)::int as n from signals where person = 'anna'`
    expect(signals!.n as number).toBeGreaterThanOrEqual(2)
  })

  test('a person who has stopped the bot reads it in the state and in the trial', async () => {
    await connect('anna', 11)
    await bot(member(11, 'kicked'))
    expect((await stateOf('anna')).state).toBe('blocked')
    await bot(member(11, 'member'))
    expect((await stateOf('anna')).state).toBe('on')

    await database.client`update nuxt_stack_telegram.links set chat = ${String(STOPPED)}`
    const trial = (await (await call('anna', 'POST', '/trial')).json()) as TelegramTrial

    expect(trial).toEqual({ text: 'Бот остановлен: откройте его в Telegram и нажмите «Запустить»', isOk: false })
    expect((await stateOf('anna')).state).toBe('blocked')
  })

  test('an «enter as» visit sees the chat and changes nothing', async () => {
    await connect('anna', 11)
    api.requests.length = 0
    const visit = { cookie: 'user=anna; visit=boris' }

    const seen = await call(undefined, 'GET', '', { headers: visit })
    expect([seen.status, ((await seen.json()) as TelegramLinkState).state]).toEqual([200, 'on'])
    for (const [method, path] of [
      ['POST', '/invite'],
      ['POST', '/trial'],
      ['DELETE', ''],
    ] as const) {
      expect(await refusalOf(await call(undefined, method, path, { headers: visit }))).toEqual([403, OWN_VISIT])
    }
    const [invites] = await database.client`select count(*)::int as n from nuxt_stack_telegram.invites`
    expect([await linkedCount(), invites!.n, sent()]).toEqual([1, 0, []])
  })

  test('without a bot nothing is offered, nothing is told to Telegram, and a chat can still be disconnected', async () => {
    await database.client`insert into nuxt_stack_telegram.links (person, chat) values ('anna', '11')`
    const bare = await start({ ...CLUSTER, BOT_TOKEN: '' })

    expect(await stateOf('anna', bare)).toEqual({ state: 'on' })
    for (const path of ['/invite', '/trial']) {
      expect(await refusalOf(await call('anna', 'POST', path, {}, bare))).toEqual([409, 'Telegram здесь не настроен'])
    }
    expect((await bot(message(11, '/stop'), bare)).status).toBe(401)
    expect((await call('anna', 'DELETE', '', {}, bare)).status).toBe(200)

    expect([await linkedCount(), api.requests]).toEqual([0, []])
    bare.kill('SIGKILL')
  })

  test('a refused token is told once an hour, and the start does not try again', async () => {
    await database.client`insert into nuxt_stack_telegram.links (person, chat) values ('anna', '11')`
    const refused = await start({ ...CLUSTER, BOT_TOKEN: REFUSED })
    await refused.printed(/не принимает токен бота/u)

    const trial = (await (await call('anna', 'POST', '/trial', {}, refused)).json()) as TelegramTrial
    await Bun.sleep(1_500)

    expect(trial.isOk).toBe(false)
    expect(webhooksSet()).toHaveLength(1)
    expect(refused.output().match(/не принимает токен бота/gu)).toHaveLength(1)
    expect(refused.output()).not.toContain('2345678901')
    refused.kill('SIGKILL')
  })
})

describe.each(engines)('in $name', ({ launch }) => {
  test('the row connects, shows when the last message arrived, tries and disconnects', async () => {
    const browser = await launch()
    try {
      const context = await browser.newContext()
      await context.addCookies([{ name: 'user', value: 'anna', url: server.origin }])
      const page = await context.newPage()
      await page.goto(server.origin)
      const textOf = (selector: string) => page.locator(selector).textContent()
      const shows = (selector: string, words: RegExp) =>
        until(`${selector}: ${String(words)}`, async () =>
          words.test((await textOf(selector)) ?? '') ? true : undefined,
        )

      await shows('[data-state]', /^off$/u)
      expect(await textOf('[data-row]')).toBe('Telegram |  | my_portal_bot | Сообщения будут приходить на почту')
      await page.click('[data-connect]')
      await shows('[data-link]', /^https:\/\/t\.me\/my_portal_bot\?start=link_[\w-]{22}$/u)

      const url = new URL((await textOf('[data-link]'))!)
      await bot(message(11, `/start ${url.searchParams.get('start')!}`))
      await page.click('[data-refresh]')
      await shows('[data-state]', /^on$/u)
      expect(await textOf('[data-row]')).toContain('@user11')
      expect(await textOf('[data-last]')).toMatch(/^Последнее сообщение дошло сегодня в \d{2}:\d{2}$/u)

      await page.click('[data-check]')
      await shows('[data-trial]', /^true Сообщение отправлено/u)
      await page.click('[data-check]')
      await shows('[data-trial]', /^failed Только что проверяли/u)

      await page.click('[data-disconnect]')
      await shows('[data-state]', /^off$/u)
      expect(await columnOf('anna')).toBeNull()
    } finally {
      await browser.close()
    }
  })
})
