import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test'
import { createHmac } from 'node:crypto'

import { defineSentryAlertHandler, type SentryAlertSettings } from '../../src/sentry/alerts/index.ts'

const SECRET = 'webhook-secret'
const LIMIT = 1024 * 1024

let settings: SentryAlertSettings
let messages: string[] = []
const handler = defineSentryAlertHandler(() => settings)

let consoleInfo: Mock<typeof console.info>

beforeEach(() => {
  messages = []
  settings = {
    secret: SECRET,
    title: 'my-app',
    send: async (html) => {
      messages.push(html)
    },
  }
  consoleInfo = spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  consoleInfo.mockRestore()
})

const sign = (body: string | Uint8Array, secret = SECRET): string =>
  createHmac('sha256', secret).update(body).digest('hex')

/** Запрос с `waitUntil`, каким его отдаёт сервер: обещания копятся в `pending`. */
function request(body: string | ReadableStream | undefined, headers: Record<string, string>) {
  const pending: Promise<unknown>[] = []
  const req = new Request('https://example.com/api/sentry-alert-webhook', {
    method: 'POST',
    headers,
    ...(body === undefined ? {} : { body, duplex: 'half' }),
  })
  Object.defineProperty(req, 'waitUntil', {
    value: (work: Promise<unknown>) => {
      pending.push(work)
    },
  })
  return { req, pending }
}

const signed = (body: string, resource = 'event_alert') =>
  request(body, { 'sentry-hook-signature': sign(body), 'sentry-hook-resource': resource })

/** Тело отдаётся кусками по требованию; `pulls` — сколько раз его читали. */
function bodyStream(chunks: number, chunkBytes: number) {
  const source = { pulls: 0, cancelled: false, stream: undefined as ReadableStream | undefined }
  source.stream = new ReadableStream(
    {
      pull(controller) {
        source.pulls += 1
        if (source.pulls > chunks) controller.close()
        else controller.enqueue(new Uint8Array(chunkBytes).fill(0x20))
      },
      cancel() {
        source.cancelled = true
      },
    },
    { highWaterMark: 0 },
  )
  return source
}

const ALERT = JSON.stringify({
  action: 'triggered',
  data: {
    event: {
      title: 'TypeError: <x> is undefined',
      culprit: 'server/api/x.ts',
      web_url: 'https://sentry.example.com/issues/1/events/2/?a=1&b=2',
    },
  },
})

/* Отказ без `throw`: брошенная ошибка отдала бы тело с описанием. */
async function refusal(req: Request): Promise<[number, string]> {
  const response = await handler.fetch(req)
  return [response.status, await response.text()]
}

describe('отказы', () => {
  test('секрета нет — 503, тело не читается', async () => {
    settings.secret = ''
    const source = bodyStream(1, 8)

    expect(await refusal(request(source.stream, { 'sentry-hook-signature': sign(ALERT) }).req)).toEqual([503, ''])

    expect(source.pulls).toBe(0)
  })

  test('подписи нет — 401, тело не читается', async () => {
    const source = bodyStream(1, 8)

    expect(await refusal(request(source.stream, {}).req)).toEqual([401, ''])

    expect(source.pulls).toBe(0)
  })

  test('длина в заголовке больше предела — 413, тело не читается', async () => {
    const source = bodyStream(1, 8)
    const { req } = request(source.stream, {
      'sentry-hook-signature': sign(ALERT),
      'content-length': String(LIMIT + 1),
    })

    expect(await refusal(req)).toEqual([413, ''])

    expect(source.pulls).toBe(0)
  })

  test('тело по частям больше предела — 413, и остаток не читается', async () => {
    const source = bodyStream(1_000, 64 * 1024)

    expect(await refusal(request(source.stream, { 'sentry-hook-signature': sign(ALERT) }).req)).toEqual([413, ''])

    expect(source.pulls).toBeLessThan(20)
    expect(source.cancelled).toBe(true)
  })

  test('ровно предел принимается', async () => {
    const body = `${ALERT}${' '.repeat(LIMIT - Buffer.byteLength(ALERT))}`

    expect((await handler.fetch(signed(body).req)).status).toBe(200)
  })

  test.each<[string, string | undefined]>([
    ['нет тела', undefined],
    ['пустое тело', ''],
  ])('%s — 400', async (_name, body) => {
    expect(await refusal(request(body, { 'sentry-hook-signature': sign('') }).req)).toEqual([400, ''])
  })

  test.each<[string, string]>([
    ['другой секрет', sign(ALERT, 'other-secret')],
    ['другое тело', sign(`${ALERT} `)],
    ['короче', 'deadbeef'],
    ['пустая', ''],
    ['с хвостом', `${sign(ALERT)}zz`],
    ['не шестнадцатеричная нужной длины', 'z'.repeat(64)],
  ])('чужая подпись — 401, а не 500: %s', async (_name, signature) => {
    const { req, pending } = request(ALERT, {
      'sentry-hook-signature': signature,
      'sentry-hook-resource': 'event_alert',
    })

    expect(await refusal(req)).toEqual([401, ''])

    expect(pending).toHaveLength(0)
    expect(messages).toHaveLength(0)
  })

  test('подпись считается по байтам тела, а не по прочитанной строке', async () => {
    /* Неверный UTF-8 после разбора в строку стал бы другими байтами. */
    const body = new Uint8Array([...Buffer.from('{"data":{},"x":"'), 0xff, ...Buffer.from('"}')])
    const { req } = request(new Blob([body]).stream(), {
      'sentry-hook-signature': sign(body),
      'sentry-hook-resource': 'event_alert',
    })

    expect((await handler.fetch(req)).status).toBe(200)
  })

  test.each(['installation', 'metric_alert', 'comment'])('чужой вид события принят без отправки: %s', async (kind) => {
    const { req, pending } = signed(ALERT, kind)

    const response = await handler.fetch(req)

    expect([response.status, await response.json()]).toEqual([200, { ok: true, skipped: kind }])
    expect(pending).toHaveLength(0)
    expect(messages).toHaveLength(0)
  })
})

async function messageFor(payload: unknown, resource = 'event_alert'): Promise<string> {
  const { req, pending } = signed(JSON.stringify(payload), resource)
  expect(await (await handler.fetch(req)).json()).toEqual({ ok: true })
  await Promise.all(pending)
  return messages.at(-1) ?? ''
}

describe('сообщение', () => {
  test('алерт: проект, заголовок, место и ссылка, всё экранировано', async () => {
    settings.title = 'my-app & co'

    expect(await messageFor(JSON.parse(ALERT))).toBe(
      [
        '🔴 <b>my-app &amp; co</b>',
        '',
        '<b>TypeError: &lt;x&gt; is undefined</b>',
        '<code>server/api/x.ts</code>',
        '',
        '🔗 <a href="https://sentry.example.com/issues/1/events/2/?a=1&amp;b=2">Открыть в Sentry</a>',
      ].join('\n'),
    )
  })

  test.each<[string, object, string[]]>([
    [
      'сообщение и location события',
      { event: { message: 'лог-сообщение', location: 'app.ts:1' } },
      ['<b>лог-сообщение</b>', '<code>app.ts:1</code>'],
    ],
    [
      'issue: web_url',
      { issue: { title: 'Error: boom', culprit: 'POST /api/x', web_url: 'https://sentry.example.com/issues/3/' } },
      [
        '<b>Error: boom</b>',
        '<code>POST /api/x</code>',
        '🔗 <a href="https://sentry.example.com/issues/3/">Открыть в Sentry</a>',
      ],
    ],
    [
      'issue: permalink, пока web_url нет',
      { issue: { title: 'Error: boom', permalink: 'https://sentry.example.com/issues/4/' } },
      ['<a href="https://sentry.example.com/issues/4/">'],
    ],
    [
      'issue без ссылок: короткий номер',
      { issue: { title: 'Error: boom', shortId: 'MY-APP-A', permalink: null } },
      ['<b>Error: boom</b>\nMY-APP-A'],
    ],
    ['пустая нагрузка', {}, ['<b>Unknown error</b>']],
  ])('%s', async (_name, data, parts) => {
    const message = await messageFor({ action: 'created', data }, 'issue')

    for (const part of parts) expect(message).toContain(part)
    if (!parts.some((part) => part.includes('<a '))) expect(message).not.toContain('<a ')
  })
})

/* Форма из документации: docs.sentry.io/integrations/integration-platform/webhooks/issues */
const issuePayload = (action: string, status: string, substatus: string) => ({
  action,
  installation: { uuid: '00000000-0000-4000-8000-000000000000' },
  data: {
    issue: {
      url: 'https://sentry.example.com/api/0/organizations/my-org/issues/1/',
      web_url: 'https://sentry.example.com/issues/1/',
      project_url: 'https://sentry.example.com/issues/?project=1',
      id: '1',
      shortId: 'MY-APP-1',
      title: 'Error: boom',
      culprit: 'POST /api/x',
      permalink: 'https://sentry.example.com/issues/1/',
      level: 'error',
      status,
      substatus,
      statusDetails: {},
      issueType: 'error',
      issueCategory: 'error',
    },
  },
  actor: { type: 'application', id: 'sentry', name: 'Sentry' },
})

describe('вид issue: алерт только о новой и вернувшейся поломке', () => {
  test.each([
    ['created', 'unresolved', 'new'],
    ['unresolved', 'unresolved', 'regressed'],
  ])('%s отправляется', async (action, status, substatus) => {
    expect(await messageFor(issuePayload(action, status, substatus), 'issue')).toContain('<b>Error: boom</b>')
  })

  test.each([
    ['resolved', 'resolved', 'ongoing'],
    ['assigned', 'unresolved', 'ongoing'],
    ['archived', 'ignored', 'archived_until_escalating'],
  ])('%s принимается без отправки', async (action, status, substatus) => {
    const { req, pending } = signed(JSON.stringify(issuePayload(action, status, substatus)), 'issue')

    const response = await handler.fetch(req)

    expect([response.status, await response.json()]).toEqual([200, { ok: true, skipped: `issue.${action}` }])
    expect(pending).toHaveLength(0)
    expect(messages).toHaveLength(0)
  })
})

describe('ответ Sentry не ждёт Telegram', () => {
  test('ответ приходит, пока отправка ещё идёт, а выключение о ней знает', async () => {
    const gate = Promise.withResolvers<void>()
    settings.send = () => gate.promise
    const { req, pending } = signed(ALERT)

    const response = await handler.fetch(req)

    expect(response.status).toBe(200)
    expect(pending).toHaveLength(1)
    expect(Bun.peek.status(pending[0])).toBe('pending')
    gate.resolve()
    await pending[0]
  })

  test.each<[string, SentryAlertSettings['send']]>([
    ['отклонённый промис', () => Promise.reject(new Error('транспорт упал'))],
    [
      'синхронный бросок',
      () => {
        throw new Error('транспорт упал')
      },
    ],
  ])('сбой своего транспорта — строка в лог, а не ошибка процесса: %s', async (_name, send) => {
    settings.send = send
    const { req, pending } = signed(ALERT)

    expect((await handler.fetch(req)).status).toBe(200)

    await expect(Promise.all(pending)).resolves.toBeDefined()
    expect(Bun.inspect(consoleInfo.mock.calls)).toContain('транспорт упал')
  })

  test('waitUntil, бросающий из-за прокси над запросом, не роняет ответ и отправку', async () => {
    const req = new Request('https://example.com/', {
      method: 'POST',
      body: ALERT,
      headers: { 'sentry-hook-signature': sign(ALERT), 'sentry-hook-resource': 'event_alert' },
    })
    /* Так выглядит запрос за обёрткой `nuxt/server`: свойство неконфигурируемое, а прокси отдаёт не его. */
    Object.defineProperty(req, 'waitUntil', { value: () => {} })
    const proxied = new Proxy(req, {
      get(target, property) {
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })

    const response = await handler.fetch(proxied)

    expect([response.status, await response.json()]).toEqual([200, { ok: true }])
    expect(messages).toHaveLength(1)
  })
})
