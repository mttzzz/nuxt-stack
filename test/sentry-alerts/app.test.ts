import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { type BotReply, type FakeBotApi, ok, startBotApi } from '../telegram/fake-bot-api.ts'

/* Прод-сборка потребителя под Bun: ручка отвечает раньше, чем Telegram, а выключение дожидается отправки. */

setDefaultTimeout(60_000)

const SECRET = 'fixture-webhook-secret'
const TOKEN = ['1234567890', `AAH${'x0_-'.repeat(8)}`].join(':')
const ALERT = JSON.stringify({ data: { event: { title: 'тест вебхука', web_url: 'https://sentry.example.com/1' } } })

let dir: string
let bot: FakeBotApi
let server: RunningServer | undefined
/** Ответы Telegram придерживаются, пока тест не отпустит. */
let release: (reply: BotReply) => void

beforeAll(async () => {
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app') })
  await buildFixture(dir, {})
}, 180_000)

afterAll(async () => {
  await (dir && removeFixture(dir))
})

afterEach(() => {
  server?.kill('SIGKILL')
  server = undefined
  bot.stop()
})

async function start(): Promise<RunningServer> {
  const gate = Promise.withResolvers<BotReply>()
  release = gate.resolve
  bot = startBotApi(() => gate.promise)
  server = await startServer(dir, {
    TELEGRAM_ORIGIN: bot.origin,
    TELEGRAM_TOKEN: TOKEN,
    TELEGRAM_CHAT_ID: '-100500',
    WEBHOOK_SECRET: SECRET,
  })
  return server
}

const post = (to: RunningServer, body = ALERT, query = ''): Promise<Response> =>
  fetch(`${to.origin}/api/sentry-alert-webhook${query}`, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'sentry-hook-resource': 'event_alert',
      'sentry-hook-signature': createHmac('sha256', SECRET).update(body).digest('hex'),
    },
    signal: AbortSignal.timeout(5_000),
  })

describe('собранный сервер', () => {
  test('отвечает раньше Telegram, а выключение дожидается отправки и только потом закрывает пулы', async () => {
    const app = await start()

    const response = await post(app)

    expect([response.status, await response.json()]).toEqual([200, { ok: true }])
    await bot.received(1)
    expect(bot.requests[0]?.body).toMatchObject({ chat_id: '-100500', text: expect.stringContaining('тест вебхука') })

    app.kill('SIGTERM')
    /* Настоящее время: выключается чужой процесс, и «ещё не вышел» можно только переждать. Без ожидания отправки он выходит за
       миллисекунды. */
    await delay(500)
    expect(Bun.peek.status(app.exited)).toBe('pending')
    expect(app.output()).not.toContain('pool closed')

    release(ok())

    expect(await app.exited).toBe(0)
    expect(app.output()).toContain('pool closed')
    expect(app.output()).not.toContain('оборвана')
  })

  test('за middleware на nuxt/server отвечает 200 и отправляет', async () => {
    const app = await start()
    release(ok())

    const response = await post(app, ALERT, '?wrapped')

    expect([response.status, await response.json()]).toEqual([200, { ok: true }])
    await bot.received(1)
  })

  test('тело больше мегабайта — 413, ничего не отправлено', async () => {
    const app = await start()
    release(ok())
    const body = `${ALERT}${' '.repeat(2 * 1024 * 1024)}`

    expect((await post(app, body)).status).toBe(413)

    expect(bot.requests).toHaveLength(0)
  })

  test('отказ Telegram: строка в лог без токена и текста сообщения', async () => {
    const app = await start()
    release({ status: 401, body: JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }) })

    expect((await post(app)).status).toBe(200)

    await app.printed('сообщение не отправлено')
    expect(app.output()).toContain('401 Unauthorized')
    expect(app.output()).not.toContain(TOKEN)
    expect(app.output()).not.toContain('тест вебхука')
  })
})
