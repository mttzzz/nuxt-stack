import { describe, expect, test } from 'bun:test'

import { cleanBrowserEvent, cleanStrings } from '../../src/sentry/privacy.ts'
import { cleanText } from '../../src/sentry/runtime/utils/server-text.ts'
import { BOT, INIT_DATA, LAUNCH, PRIVATE_TEXT, SIGNATURE } from './helpers/secrets.ts'

const encoded = encodeURIComponent
const API = 'https://api.telegram.org'
const UUID = '6f1c2a8e-3b7d-4c11-9a52-0e4f8d2b7c13'

/* The server and the browser share one list of secrets. */
describe.each<[string, (text: string) => string]>([
  ['сервер', cleanText],
  ['браузер', cleanBrowserEvent],
])('секреты в тексте: %s', (_where, clean) => {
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
    expect(clean(text)).toBe(expected)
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
    breadcrumbs: [
      { category: 'navigation', data: { from: `/orders?page=2${fragment}`, to: `/${fragment}` } },
      { category: 'fetch', data: { url: `https://api.example.com/x?y=1${fragment}`, status_code: 200 } },
      { category: 'console', message: `открыт ${page}${fragment} из почты` },
    ],
    exception: { values: [{ value: 'сбой', stacktrace: { frames: [{ filename: page + fragment, lineno: 12 }] } }] },
    contexts: { load: { url: page + fragment, online: true, pending: [] } },
    extra: { args: [{ href: `<a href="/orders${fragment}">` }, null, 7] },
  })
  const cleaned = cleanBrowserEvent(event(LAUNCH))

  expect(cleaned).toEqual(event(''))
  expect(JSON.stringify(cleaned)).not.toMatch(new RegExp(`tgWebApp|${SIGNATURE}|${PRIVATE_TEXT}`, 'u'))
})

test.each([
  ['полный', '(https://app.example.com/a?b=1#c)', '(https://app.example.com/a?b=1'],
  ['от корня', "to='/#/orders#c' /x#y", "to='/ /x"],
  ['не адрес', 'owner/repo#5, #app, a#b/c', 'owner/repo#5, #app, a#b/c'],
])('фрагмент адреса в тексте: %s', (_name, text, expected) => {
  expect(cleanBrowserEvent(text)).toBe(expected)
})

test('картинка в `data:` не вешает вкладку: строку без фрагмента правила проходят один раз', () => {
  const image = `data:image/png;base64,${'+/'.repeat(100_000)}`
  const startedAt = performance.now()

  expect(cleanBrowserEvent(image)).toBe(image)
  expect(performance.now() - startedAt).toBeLessThan(1000)
})
