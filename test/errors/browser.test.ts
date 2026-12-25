import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, Page } from 'playwright-core'

import type { kit as Kit, Observed, Scenario } from './helpers/browser-kit.ts'
import { engines } from './helpers/browsers.ts'
import type { FaultServer } from './helpers/fault-server.ts'
import { openKit, startKitServer } from './helpers/page.ts'

/* A table of failure forms: a real ofetch, a real engine and a real server that drops the
   connection where told to. */

setDefaultTimeout(60_000)

/* A page global: only code inside `page.evaluate` uses it. */
declare const kit: typeof Kit

const NO_LINK = 'Нет связи, попробуйте ещё раз'
const NO_ANSWER = 'Сервер не отвечает, попробуйте ещё раз'
const UNAVAILABLE = 'Сервис недоступен, попробуйте через минуту'
const UNKNOWN = 'Связь оборвалась. Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять'

type Expected = Partial<Observed> & { thrown: string }

const rows: [string, Scenario, Expected][] = [
  ['обрыв до заголовков', 'drop', { thrown: 'FetchError', cause: 'TypeError', kind: 'network', shown: NO_LINK }],
  ['обрыв записи POST', 'dropPost', { thrown: 'FetchError', kind: 'network', unknown: true, shown: UNKNOWN }],
  ['обрыв записи PATCH', 'dropPatch', { thrown: 'FetchError', kind: 'network', unknown: false, shown: NO_LINK }],
  ['тело оборвалось после 200', 'cut', { thrown: 'TypeError', kind: 'network', shown: NO_LINK }],
  ['обрезанный JSON строкой', 'truncated', { thrown: 'MalformedResponseError', kind: 'network', shown: NO_LINK }],
  ['отмена до ответа', 'abortBefore', { thrown: 'FetchError', cause: 'AbortError', kind: 'aborted' }],
  /* A bare AbortError: there is no signal in it, and Firefox names a cut-off body the same way. */
  ['отмена посреди тела', 'abortMid', { thrown: 'AbortError', kind: 'network', shown: NO_LINK }],
  ['отмена вызывающим при заданном сроке', 'abortCombined', { thrown: 'FetchError', kind: 'aborted' }],
  ['вышел срок timeoutSignal', 'timeoutSignal', { thrown: 'FetchError', kind: 'timeout', shown: NO_ANSWER }],
  ['вышел срок опции timeout', 'timeoutOption', { thrown: 'FetchError', kind: 'timeout', shown: NO_ANSWER }],
  ['вышел срок вместе с сигналом', 'timeoutCombined', { thrown: 'FetchError', kind: 'timeout', shown: NO_ANSWER }],
  /* WebKit calls this `AbortError` too: the kind differs, but the user does see something. */
  [
    'вышел срок посреди тела',
    'timeoutMid',
    { thrown: expect.any(String), kind: expect.stringMatching(/timeout|network/u) },
  ],
  ['HTML 503 шлюза', 'gateway', { thrown: 'FetchError', kind: 'unavailable', status: 503, shown: UNAVAILABLE }],
  ['HTML 503 шлюза на POST', 'gatewayPost', { thrown: 'FetchError', unknown: true, shown: UNKNOWN }],
  [
    'свой 502 с причиной',
    'ownRefusal',
    { thrown: 'FetchError', kind: 'unavailable', unknown: false, shown: 'Банк не принял платёж' },
  ],
  [
    '401 text/plain',
    'plain401',
    { thrown: 'FetchError', kind: 'unauthorized', shown: 'Сессия кончилась, войдите заново' },
  ],
  [
    'Better Auth: code сверху, текст английский',
    'betterAuth',
    { thrown: 'FetchError', kind: 'rejected', code: 'INVALID_OTP', shown: 'Не получилось' },
  ],
  [
    'подсказка поля по-русски в data.issues',
    'issues',
    { thrown: 'FetchError', kind: 'rejected', text: 'Укажите почту', shown: 'Укажите почту' },
  ],
  ['500 Server Error', 'serverError', { thrown: 'FetchError', kind: 'server', shown: 'Не получилось' }],
]

const json = (status: number, body: object) => ({ status, body: JSON.stringify(body) })

let server: FaultServer
beforeAll(async () => {
  server = await startKitServer({
    '/truncated': { body: '{"items":[1,2' },
    '/gateway': {
      status: 503,
      type: 'text/html',
      body: '<html><body>503 Service Temporarily Unavailable</body></html>',
    },
    '/own': json(502, { message: 'Банк не принял платёж', data: { code: 'UPSTREAM' } }),
    '/plain401': { status: 401, type: 'text/plain', body: 'Unauthorized' },
    '/better-auth': json(400, { code: 'INVALID_OTP', message: 'Invalid OTP' }),
    '/issues': json(400, {
      status: 400,
      message: 'Validation failed',
      data: { issues: [{ message: 'Укажите почту' }] },
    }),
    '/server': json(500, { status: 500, message: 'Server Error', unhandled: true }),
  })
})
afterAll(() => server.stop())

describe.each(engines.map(({ name, launch }) => [name, launch] as const))('%s', (_name, launch) => {
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    browser = await launch()
    page = await openKit(browser, server.url)
  })
  afterAll(() => browser.close())

  test.each(rows)('%s', async (_title, scenario, expected) => {
    const observed = await page.evaluate((name) => kit.observe(name), scenario)
    expect(observed).toMatchObject(expected)
    if (expected.kind === 'aborted') expect(observed).not.toHaveProperty('shown')
    else expect(observed).toHaveProperty('shown')
  })
})
