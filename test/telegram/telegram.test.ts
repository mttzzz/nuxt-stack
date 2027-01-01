import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test'
import { setTimeout as delay } from 'node:timers/promises'

import { BotApiError, callBotApi, createTelegram } from '../../src/telegram/index.ts'
import { mayWrite } from '../../src/telegram/reach.ts'
import { startSdk } from '../sentry/helpers/sdk.ts'
import { type BotReply, type FakeBotApi, json, ok, redirectBotApi, startBotApi } from './fake-bot-api.ts'

/* Bun's real fetch against a fake Bot API on TCP: the deadline, the retry, and what goes into the log and into errors. */

/* A made-up token of the real shape, built from parts: the secret scanner would take a whole string for someone's real one. */
const TOKEN = ['1234567890', `AAH${'x0_-'.repeat(8)}`].join(':')
const CHAT = -1_002_003_004_005
const CODE = ['login', 'code', '482913'].join('-')

let api: FakeBotApi | undefined
let redirect: Mock<typeof fetch> | undefined
let output: string[] = []
const spies = (['info', 'warn', 'error', 'log', 'debug'] as const).map(
  (method) => () =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map((argument) => Bun.inspect(argument)).join(' '))
    }),
)
let consoleSpies: { mockRestore: () => void }[] = []

beforeEach(() => {
  output = []
  consoleSpies = spies.map((start) => start())
})

afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore()
  redirect?.mockRestore()
  api?.stop()
  redirect = undefined
  api = undefined
})

function fake(reply?: Parameters<typeof startBotApi>[0]): FakeBotApi {
  api = startBotApi(reply)
  redirect = redirectBotApi(api.origin)
  return api
}

const telegram = (budgetMs = 5_000) => createTelegram(() => ({ token: TOKEN, chatId: CHAT }), { budgetMs })

const failureOf = (promise: Promise<unknown>): Promise<BotApiError> =>
  promise.then(
    () => {
      throw new Error('вызов удался')
    },
    (error: unknown) => {
      if (error instanceof BotApiError) return error
      throw error
    },
  )

/** Everything from an error that can end up in a log, a response or an event. */
const everything = (error: Error): string =>
  [String(error), error.message, error.stack, Bun.inspect(error), JSON.stringify(Object.entries(error))].join('\n')

describe('отправка', () => {
  test('успех: метод, чат числом, HTML без превью', async () => {
    const bot = fake()

    expect(await telegram().send('<b>привет</b>')).toEqual({ status: 'sent' })

    expect(bot.requests).toHaveLength(1)
    expect(bot.requests[0]?.path).toBe(`/bot${TOKEN}/sendMessage`)
    expect(bot.requests[0]?.body).toEqual({
      chat_id: CHAT,
      text: '<b>привет</b>',
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    })
  })

  test('нижний слой отдаёт result метода', async () => {
    fake(() => ok({ message_id: 42 }))

    expect(await callBotApi(TOKEN, 'sendRichMessage', { chat_id: CHAT }, { budgetMs: 5_000 })).toEqual({
      message_id: 42,
    })
  })

  test('длинное сообщение обрезается до предела, а не отвергается', async () => {
    const bot = fake()

    await telegram().send(`<pre>${'x'.repeat(5_000)}</pre>`)

    expect(bot.requests[0]?.body).toMatchObject({ text: `<pre>${'x'.repeat(4_095)}…</pre>` })
  })

  test('пустой токен или чат: skipped без запроса и одна строка в лог на процесс', async () => {
    const bot = fake()
    const settings = [
      { token: '', chatId: CHAT },
      { token: undefined, chatId: CHAT },
      { token: TOKEN, chatId: '' },
      { token: TOKEN, chatId: undefined },
    ]

    const results = await Promise.all(settings.map((value) => createTelegram(() => value).send(CODE)))

    expect(results).toEqual(settings.map(() => ({ status: 'skipped' })))
    expect(bot.requests).toHaveLength(0)
    expect(output).toHaveLength(1)
    expect(output[0]).toContain('[telegram]')
  })

  test('не бросает, даже если бросают настройки', async () => {
    const result = await createTelegram(() => {
      throw new Error('конфиг недоступен')
    }).send('x')

    expect(result).toEqual({ status: 'failed', reason: 'конфиг недоступен' })
  })

  test('экранирует подстановки', () => {
    expect(telegram().escape('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;')
  })
})

/* Asked of the gate alone: with a broken one a message would go to the real Telegram. What a built server does is in link-app.test.ts. */
describe('a test of a project', () => {
  test('writes where it has put its own fetch, of whatever kind, and nowhere without one', () => {
    const real = globalThis.fetch
    expect(mayWrite()).toBe(false)

    const answer = async () => Response.json({ ok: true })
    const spy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(answer, { preconnect: () => {} }))
    expect(mayWrite()).toBe(true)
    spy.mockRestore()
    expect(mayWrite()).toBe(false)

    globalThis.fetch = Object.assign(answer, { preconnect: () => {} })
    try {
      expect(mayWrite()).toBe(true)
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('отказы Telegram', () => {
  test('401: failed с причиной, повтора нет', async () => {
    const bot = fake(() => json(401, { ok: false, error_code: 401, description: 'Unauthorized' }))

    expect(await telegram().send('x')).toEqual({ status: 'failed', reason: 'Telegram sendMessage: 401 Unauthorized' })

    expect(bot.requests).toHaveLength(1)
    expect(output.join('\n')).toContain('401 Unauthorized')
  })

  test('429: пауза из retry_after достаётся вызывающему, повтора нет', async () => {
    const bot = fake(() =>
      json(429, {
        ok: false,
        error_code: 429,
        description: 'Too Many Requests: retry after 5',
        parameters: { retry_after: 5 },
      }),
    )

    const error = await failureOf(callBotApi(TOKEN, 'sendMessage', {}, { budgetMs: 5_000 }))

    expect(error).toMatchObject({ status: 429, retryAfter: 5, description: 'Too Many Requests: retry after 5' })
    expect(bot.requests).toHaveLength(1)
  })

  test('страница шлюза вместо JSON: статус ответа, повтора нет', async () => {
    const bot = fake((): BotReply => ({ status: 502, body: '<html>Bad Gateway</html>' }))

    const error = await failureOf(callBotApi(TOKEN, 'sendMessage', {}, { budgetMs: 5_000 }))

    expect(error.status).toBe(502)
    expect(bot.requests).toHaveLength(1)
  })

  test('обрыв посреди тела: ответ уже был, повтора нет', async () => {
    const bot = fake(() => 'cut')

    const error = await failureOf(callBotApi(TOKEN, 'sendMessage', {}, { budgetMs: 5_000 }))

    expect(error.status).toBe(200)
    expect(bot.requests).toHaveLength(1)
  })

  test('тег из текста сообщения, который цитирует Telegram, в причину не попадает', async () => {
    fake(() =>
      json(400, {
        ok: false,
        error_code: 400,
        description: `Bad Request: can't parse entities: Unsupported start tag "${CODE}" at byte offset 9`,
      }),
    )

    const result = await telegram().send(`<${CODE}>`)

    expect(JSON.stringify(result)).not.toContain(CODE)
    expect(result).toMatchObject({ reason: expect.stringContaining('byte offset 9') })
    expect(output.join('\n')).not.toContain(CODE)
  })
})

describe('срок и повтор', () => {
  test('молчание: failed по сроку, второго сообщения нет', async () => {
    const bot = fake(() => 'hang')

    expect(await telegram(200).send('x')).toEqual({
      status: 'failed',
      reason: 'Telegram sendMessage: нет ответа за 200 мс',
    })
    /* Real time: a late second request has no way to announce itself, we can only wait for it. */
    await delay(300)

    expect(bot.requests).toHaveLength(1)
  })

  test('соединение из пула закрыто под запросом: один повтор мимо пула', async () => {
    /* Two connections in the pool, and the server closes both on the next request: a retry from the pool would hit a closed one again. */
    const bothArrived = Promise.withResolvers<void>()
    const bot = fake(async (request) => {
      if (request.served > 1) return 'close'
      if (request.connection === 2) bothArrived.resolve()
      await bothArrived.promise
      return ok()
    })
    await Promise.all([telegram().send('a'), telegram().send('b')])

    expect(await telegram().send('c')).toEqual({ status: 'sent' })

    expect(bot.requests.slice(2).map((request) => [request.connection > 2, request.served])).toEqual([
      [false, 2],
      [true, 1],
    ])
  })

  test('рвётся каждое соединение: ровно две попытки', async () => {
    const bot = fake(() => 'close')

    const error = await failureOf(callBotApi(TOKEN, 'sendMessage', {}, { budgetMs: 5_000 }))

    expect(error.code).toBe('ECONNRESET')
    expect(error.status).toBeUndefined()
    expect(bot.requests).toHaveLength(2)
  })

  test('срок один на обе попытки: повтор получает остаток', async () => {
    /* Real time: `AbortSignal.timeout` measures the deadline, fake timers cannot move it. */
    const bot = fake(async () => {
      if (bot.requests.length > 1) return 'hang'
      await delay(400)
      return 'close'
    })
    const startedAt = performance.now()

    const result = await telegram(600).send('x')

    const elapsed = performance.now() - startedAt
    expect(result).toEqual({ status: 'failed', reason: 'Telegram sendMessage: нет ответа за 600 мс' })
    expect(bot.requests).toHaveLength(2)
    expect(elapsed).toBeGreaterThanOrEqual(590)
    expect(elapsed).toBeLessThan(900)
  })

  test('порт не слушает: запрос не дошёл, и вторая попытка безопасна', async () => {
    const bot = fake()
    bot.stop()

    const error = await failureOf(callBotApi(TOKEN, 'sendMessage', {}, { budgetMs: 5_000 }))

    expect(error.code).toBe('ECONNREFUSED')
    expect(redirect).toHaveBeenCalledTimes(2)
  })
})

describe('токен и текст сообщения никуда не пишутся', () => {
  test('контроль: ошибка fetch в Bun несёт токен в поле path', async () => {
    fake(() => 'close')

    const error = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: 'POST',
      body: '{}',
    }).catch((failure: unknown) => failure)

    expect(error).toMatchObject({ path: expect.stringContaining(TOKEN) })
  })

  test.each<[string, BotReply | 'refused']>([
    ['закрытое соединение', 'close'],
    ['порт не слушает', 'refused'],
    ['молчание', 'hang'],
    ['обрыв тела', 'cut'],
    ['ответ с токеном в описании', json(404, { ok: false, error_code: 404, description: `no bot ${TOKEN} here` })],
  ])('%s', async (_name, reply) => {
    const bot = fake(() => (reply === 'refused' ? 'hang' : reply))
    if (reply === 'refused') bot.stop()

    const error = await failureOf(callBotApi(TOKEN, 'sendMessage', { text: CODE }, { budgetMs: 300 }))
    const result = await telegram(300).send(CODE)

    for (const leaked of [TOKEN, CODE]) {
      expect(everything(error)).not.toContain(leaked)
      expect(JSON.stringify(result)).not.toContain(leaked)
      expect(output.join('\n')).not.toContain(leaked)
    }
    expect(result.status).toBe('failed')
    expect(error).not.toHaveProperty('path')
    expect(error.cause).toBeUndefined()
  })

  test('отказ не заводит событие Sentry: важен ли он, решает тот, кто зовёт', async () => {
    fake(() => json(401, { ok: false, error_code: 401, description: 'Unauthorized' }))
    const sdk = startSdk({})

    await telegram().send('x')

    expect(await sdk.take()).toEqual([])
    await sdk.stop()
  })
})
