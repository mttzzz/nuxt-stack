import { describe, expect, test } from 'bun:test'

import { applyRules, cleanStrings, SECRET_QUERY } from '../../src/sentry/privacy.ts'
import { cleanText } from '../../src/sentry/runtime/utils/server-text.ts'
import { openDocument } from './helpers/beacon.ts'
import { BOT, INIT_DATA, LAUNCH, PRIVATE_TEXT, SIGNATURE } from './helpers/secrets.ts'

const encoded = encodeURIComponent
const API = 'https://api.telegram.org'
const UUID = '6f1c2a8e-3b7d-4c11-9a52-0e4f8d2b7c13'

const { clean: cleanInTab } = openDocument().sender!
/* A tab hides an address parameter with a telling name in any text, the server in its own addresses. */
const inTab = (text: string): string => applyRules(text, [SECRET_QUERY])

/* The server and the browser share one list of secrets. */
describe.each<[string, (text: string) => string, (text: string) => string]>([
  ['сервер', cleanText, (text) => text],
  ['браузер', cleanInTab, inTab],
])('секреты в тексте: %s', (_where, clean, told) => {
  test.each([
    ['токен бота в адресе', `${API}/${BOT}/sendMessage`, `${API}/bot[Filtered]/sendMessage`],
    ['в адресе файла', `${API}/file/${BOT}/photos/1.jpg`, `${API}/file/bot[Filtered]/photos/1.jpg`],
    ['в конце строки', `вебхук ${BOT}`, 'вебхук bot[Filtered]'],
    [
      'несколько в одной строке',
      `${API}/${BOT}/getMe, потом ${API}/${BOT}/getUpdates`,
      `${API}/bot[Filtered]/getMe, потом ${API}/bot[Filtered]/getUpdates`,
    ],
    [
      'адрес с токеном внутри параметра',
      `/proxy?url=${encoded(`${API}/${BOT}/getMe`)}&x=1`,
      `/proxy?url=${encoded(`${API}/`)}bot[Filtered]%2FgetMe&x=1`,
    ],
    [
      'и внутри параметра параметра',
      `/a?b=${encoded(`/c?d=${encoded(`/${BOT}/getMe`)}`)}`,
      `/a?b=${encoded(`/c?d=${encoded('/')}`)}bot[Filtered]%252FgetMe`,
    ],
    [
      'строка запуска Mini App внутри параметра',
      `/sign-in?redirect=${encoded(`/orders${LAUNCH}`)}&page=2`,
      `/sign-in?redirect=${encoded('/orders#')}tgWebAppData=[Filtered]&page=2`,
    ],
    [
      'и внутри параметра параметра',
      `/a?b=${encoded(`/c?d=${encoded(LAUNCH)}`)}&page=2`,
      `/a?b=${encoded(`/c?d=${encoded('#')}`)}tgWebAppData=[Filtered]&page=2`,
    ],
    ['фрагмент сам по себе', LAUNCH, '#tgWebAppData=[Filtered]&tgWebAppVersion=7.0&x=1'],
    [
      'раскодированный (`route.hash`): подпись — в последнем поле',
      `#tgWebAppData=${INIT_DATA}&tgWebAppVersion=7.0`,
      '#tgWebAppData=[Filtered]&tgWebAppVersion=7.0',
    ],
    ['в кавычках', `{"hash":"tgWebAppData=${encoded(INIT_DATA)}","n":1}`, '{"hash":"tgWebAppData=[Filtered]","n":1}'],
    [
      'две строки запуска',
      `tgWebAppData=${encoded(INIT_DATA)} и tgWebAppData=${INIT_DATA}`,
      'tgWebAppData=[Filtered] и tgWebAppData=[Filtered]',
    ],
    ['строка запуска без имени: подпись', INIT_DATA, INIT_DATA.replace(SIGNATURE, '[Filtered]')],
    [
      'и закодированная внутри параметра',
      `/a?init=${encoded(INIT_DATA)}&page=2`,
      `/a?init=${encoded(INIT_DATA).replace(SIGNATURE, '[Filtered]')}&page=2`,
    ],
    [
      'ответ Telegram Login',
      `/login?id=7&auth_date=1700000000&hash=${SIGNATURE}`,
      '/login?id=7&auth_date=1700000000&hash=[Filtered]',
    ],
  ])('%s', (_name, text, expected) => {
    expect(clean(text)).toBe(told(expected))
  })

  test.each([
    'robot12:30',
    '/bot',
    'https://t.me/my_bot?start=1',
    'bot1234567890',
    `bot1234567890:${UUID}`,
    `bot12:${UUID.toUpperCase()}`,
    UUID,
    '.chatbot2:nth-last-of-type(2n) { color: #fff }',
    'a.robot1:-webkit-full-screen-ancestor',
    '#app > .page',
    'tgWebAppVersion=7.0&tgWebAppPlatform=ios',
    'GET /api/orders?page=2',
    `/files?hash=${SIGNATURE}`,
    `sha256 ${SIGNATURE}`,
  ])('не секрет: %s', (text) => {
    expect(clean(text)).toBe(text)
  })
})

describe('query запроса наружу', () => {
  test.each([
    ['текст FetchError', `[POST] "${API}/x?chat_id=1": 401 Unauthorized`, `[POST] "${API}/x": 401 Unauthorized`],
    ['кавычка внутри адреса', String.raw`[GET] "/x?text=a \"b\" c": <no response>`, '[GET] "/x": <no response>'],
    [
      'этот текст напечатан строкой в поле',
      String.raw`{ error: "[GET] \"/x?text=a \\\"b\\\" c\": 500", n: "?" }`,
      String.raw`{ error: "[GET] \"/x\": 500", n: "?" }`,
    ],
    [
      'он обрезан',
      '[jobs] упало: [GET] "https://api.example.com/x?phone=12',
      '[jobs] упало: [GET] "https://api.example.com/x',
    ],
    [
      'обрезан и напечатан',
      String.raw`{ error: "[GET] \"/x?phone=12", n: "?" }`,
      String.raw`{ error: "[GET] \"/x", n: "?" }`,
    ],
    [
      'поле path в журнале',
      'path: "https://api.example.com/x?phone=1",\n code: "?"',
      'path: "https://api.example.com/x",\n code: "?"',
    ],
    ['путь к файлу — не адрес', 'path: "/data/a?b.txt"', 'path: "/data/a?b.txt"'],
  ])('%s', (_name, text, expected) => {
    expect(cleanText(text)).toBe(expected)
  })
})

describe('a value in the words of a refusal by Postgres, without its error', () => {
  const SYNTAX = 'invalid input syntax for type integer:'

  test.each([
    ['the words alone', `${SYNTAX} "375290000001"`, `${SYNTAX} "[Filtered]"`],
    ['a line goes on', `row 5: ${SYNTAX} "x y", attempt 2 (of 3)`, `row 5: ${SYNTAX} "[Filtered]", attempt 2 (of 3)`],
    ['quotes in the value', `${SYNTAX} "a "b", c" (attempt 2)`, `${SYNTAX} "[Filtered]" (attempt 2)`],
    ['json in the value', `${SYNTAX} "{"a": 1, "b": "c"}"`, `${SYNTAX} "[Filtered]"`],
    ['a line break in the value', `${SYNTAX} "a\nb "c" d"`, `${SYNTAX} "[Filtered]"`],
    ['a stack after it', `${SYNTAX} "a"b"\n    at f ("x")`, `${SYNTAX} "[Filtered]"\n    at f ("x")`],
    ['cut off', `${SYNTAX} "a "b" c…`, `${SYNTAX} "[Filtered]"`],
    ['cut off after a quote', `${SYNTAX} "a "bc`, `${SYNTAX} "[Filtered]"`],
    [
      'printed in a field',
      String.raw`{ error: "${SYNTAX} \"a\"b\\\"\" now", name: "x" }`,
      String.raw`{ error: "${SYNTAX} \"[Filtered]\" now", name: "x" }`,
    ],
    [
      'cut off in a field',
      String.raw`{ e: "${SYNTAX} \"a b", n: "x" }`,
      String.raw`{ e: "${SYNTAX} \"[Filtered]\"", n: "x" }`,
    ],
    ['range', 'value "3752" is out of range for type integer', 'value "[Filtered]" is out of range for type integer'],
    ['fraction', '"1e400" is out of range for type real', '"[Filtered]" is out of range for type real'],
    ['enum', 'invalid input value for enum "Mood": "a"', 'invalid input value for enum "Mood": "[Filtered]"'],
    ['two values', `${SYNTAX} "a"\n\n${SYNTAX} "b"`, `${SYNTAX} "[Filtered]"\n\n${SYNTAX} "[Filtered]"`],
    ['day', 'date/time field value out of range: "1999-99-91"', 'date/time field value out of range: "[Filtered]"'],
    ['format', 'invalid value "a" for "YYYY"', 'invalid value "[Filtered]" for "YYYY"'],
    ['time zone', 'time zone "a "b"" not recognized', 'time zone "[Filtered]" not recognized'],
    ['search', 'syntax error in tsquery: "a b"', 'syntax error in tsquery: "[Filtered]"'],
    [
      'an error as JSON',
      JSON.stringify({ detail: 'Token "a" is invalid.', where: 'JSON data, line 1: {"k":a...', n: 1 }),
      JSON.stringify({ detail: 'Token "[Filtered]" is invalid.', where: 'JSON data, line 1: [Filtered]', n: 1 }),
    ],
  ])('%s', (_name, text, expected) => {
    expect(cleanText(text)).toBe(expected)
    expect(cleanText(expected)).toBe(expected)
  })

  test.each([
    `${SYNTAX} ""`,
    `${SYNTAX} "undefined", field "age"`,
    `${SYNTAX} "[object Object]"`,
    `${SYNTAX} "[Filtered]" in "orders"`,
    'relation "orders" does not exist',
    'null value in column "phone" of relation "orders" violates not-null constraint',
    'duplicate key value violates unique constraint "orders_pkey"',
    'value "draft" is not allowed for "status"',
    'token "abc" expired',
  ])('stays: %s', (text) => {
    expect(cleanText(text)).toBe(text)
  })
})

test('поле path события теряет query, прочие адреса — нет', () => {
  const address = 'https://api.example.com/x?page=2'
  const event = { args: [{ path: address, url: address }, { path: '/data/a?b.txt' }], [`${API}/${BOT}`]: 1 }
  expect(cleanStrings(event, cleanText)).toEqual({
    args: [{ path: 'https://api.example.com/x', url: address }, { path: '/data/a?b.txt' }],
    [`${API}/bot[Filtered]`]: 1,
  })
})

test('событие браузера: фрагмент отрезан от каждого адреса, путь и query целы', () => {
  const page = 'https://app.example.com/orders?page=2'
  const event = (fragment: string) => ({
    message: `Page not found: /old?a=1${fragment}`,
    request: { url: page + fragment, headers: { Referer: page } },
    tags: { source: page + fragment },
    trail: [
      { category: 'navigation', data: { from: `/orders?page=2${fragment}`, to: `/${fragment}` } },
      { category: 'fetch', data: { url: `https://api.example.com/x?y=1${fragment}`, status_code: 200 } },
      { category: 'console', message: `открыт ${page}${fragment} из почты` },
    ],
    exception: { values: [{ value: 'сбой', stacktrace: { frames: [{ filename: page + fragment, lineno: 12 }] } }] },
    contexts: { load: { url: page + fragment, online: true, pending: [] } },
    extra: { args: [{ href: `<a href="/orders${fragment}">` }, null, 7] },
  })
  const tab = openDocument({}, { page: page + LAUNCH, referrer: page })
  tab.sender!.event(event(LAUNCH))
  const [cleaned] = tab.events()

  expect(cleaned).toMatchObject({ ...event(''), breadcrumbs: [] })
  expect(JSON.stringify(cleaned)).not.toMatch(new RegExp(`tgWebApp|${SIGNATURE}|${PRIVATE_TEXT}`, 'u'))
})

test('an event of the browser: a field with a telling name is hidden, whatever it holds, and names are cleaned too', () => {
  const tab = openDocument()
  const args = [
    { password: 'a', accessToken: 123_456, apiKey: ['a', 7, { note: 'stays' }], otp: 12, token: '', cookie: null },
    { [`${API}/${BOT}`]: 1, inputTokens: 5000, secretName: 'stays' },
  ]
  tab.sender!.event({ extra: { args } })

  expect(tab.events()[0]?.extra?.args).toEqual([
    {
      password: '[Filtered]',
      accessToken: '[Filtered]',
      apiKey: ['[Filtered]', 7, { note: 'stays' }],
      otp: 12,
      token: '',
      cookie: null,
    },
    { [`${API}/bot[Filtered]`]: 1, inputTokens: 5000, secretName: 'stays' },
  ])
})

test.each([
  ['полный', '(https://app.example.com/a?b=1#c)', '(https://app.example.com/a?b=1'],
  ['от корня', "to='/#/orders#c' /x#y", "to='/ /x"],
  ['не адрес', 'owner/repo#5, #app, a#b/c', 'owner/repo#5, #app, a#b/c'],
])('фрагмент адреса в тексте: %s', (_name, text, expected) => {
  expect(cleanInTab(text)).toBe(expected)
})

test('картинка в `data:` не вешает вкладку: строку без фрагмента правила проходят один раз', () => {
  const image = `data:image/png;base64,${'+/'.repeat(100_000)}`
  const startedAt = performance.now()

  expect(cleanInTab(image)).toBe(image)
  expect(performance.now() - startedAt).toBeLessThan(1000)
})

test.each([
  ['backslashes', `${'\\'.repeat(100_000)}"`],
  ['an open value', `invalid input syntax for type integer: "${'x "y" '.repeat(100_000)}`],
  ['words before quotes', 'value "x" and '.repeat(70_000)],
])('a long text does not hold the pod: %s', (_name, text) => {
  const startedAt = performance.now()
  cleanText(text)
  expect(performance.now() - startedAt).toBeLessThan(1500)
})
