import { describe, expect, test } from 'bun:test'

import { debugIdOf } from '../../src/sentry/debug-id.ts'
import { addressed } from '../../src/sentry/runtime/utils/envelope.ts'

const USER = { id: 'u1', ip_address: '203.0.113.7' }
const DSN = 'https://podkey@errors.example.com/7'
const TO_POD = { user: USER, dsn: DSN, key: 'podkey', assets: '/_nuxt/' }
const HEAD = `{"event_id":"e1","dsn":"${DSN}"}\n`
const event = (fields: object) => JSON.stringify({ message: 'сбой', ...fields })

/** An envelope made of items: an item with `length` has a body of exactly that many bytes. */
const envelope = (...parts: (string | Buffer)[]) =>
  Buffer.concat([HEAD, ...parts].map((part) => (typeof part === 'string' ? Buffer.from(part) : part)))

describe('пользователь в событии конверта', () => {
  test('вписан поверх присланного, прочие поля события целы', () => {
    const source = envelope('{"type":"event"}\n', event({ user: { id: 'чужой', segment: 'beta' } }), '\n')
    expect(addressed(source, TO_POD).toString()).toBe(
      `${HEAD}{"type":"event"}\n${event({ user: { id: 'u1', segment: 'beta', ip_address: '203.0.113.7' } })}\n`,
    )
  })

  test('длина части пересчитана в байтах', () => {
    const body = event({})
    const source = envelope(
      `{"type":"event","length":${Buffer.byteLength(body)}}\n`,
      body,
      '\n{"type":"session"}\n{}\n',
    )
    const [, header, payload, ...rest] = addressed(source, TO_POD).toString().split('\n')

    expect(JSON.parse(header!)).toEqual({ type: 'event', length: Buffer.byteLength(payload!) })
    expect(JSON.parse(payload!)).toMatchObject({ user: USER })
    expect(rest).toEqual(['{"type":"session"}', '{}', ''])
  })

  test('вложение с любыми байтами проходит без изменений, событие за ним найдено', () => {
    const binary = Buffer.from([0xde, 0xad, 0x0a, 0x00, 0xff, 0x0a])
    const attachment = envelope(`{"type":"attachment","length":${binary.length}}\n`, binary, '\n')
    const result = addressed(Buffer.concat([attachment, Buffer.from(`{"type":"event"}\n${event({})}`)]), TO_POD)

    expect(result.subarray(0, attachment.length).equals(attachment)).toBe(true)
    expect(result.toString()).toEndWith(event({ user: USER }))
  })
})

describe('source maps of the browser files', () => {
  const CDN = 'https://cdn.example.com/my-app/_nuxt/'
  const frames = (...files: unknown[]) => ({
    values: [{ stacktrace: { frames: files.map((filename) => ({ filename })) } }],
  })
  function imagesOf(fields: object): unknown {
    const [, , payload] = addressed(Buffer.from(`{}\n{"type":"event"}\n${JSON.stringify(fields)}`), TO_POD)
      .toString()
      .split('\n')
    return JSON.parse(payload!).debug_meta?.images
  }

  test('each file of ours once, under its address as it stands in the frame, with the id of its name', () => {
    const images = imagesOf({
      exception: frames(`${CDN}BjX1a.js`, `${CDN}BjX1a.js`, 'https://app.example.com/orders', '<anonymous>'),
      threads: frames('/_nuxt/Cq_-2.js?v=1'),
    })

    expect(images).toEqual([
      { type: 'sourcemap', code_file: `${CDN}BjX1a.js`, debug_id: debugIdOf('BjX1a.js') },
      { type: 'sourcemap', code_file: '/_nuxt/Cq_-2.js?v=1', debug_id: debugIdOf('Cq_-2.js') },
    ])
    expect(debugIdOf('BjX1a.js')).toMatch(/^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/u)
  })

  test('`abs_path` goes before `filename`: it is what a store compares', () => {
    const stacktrace = { frames: [{ filename: 'BjX1a.js', abs_path: `${CDN}BjX1a.js` }] }
    expect(imagesOf({ exception: { values: [{ stacktrace }] } })).toMatchObject([{ code_file: `${CDN}BjX1a.js` }])
  })

  test('a name outside ASCII stands percent-encoded in a frame, and is not so on the disk', () => {
    const encoded = `${CDN}${encodeURIComponent('заказ-Bj.js')}`
    expect(imagesOf({ exception: frames(encoded, '/_nuxt/%E0%A4%A.js') })).toMatchObject([
      { code_file: encoded, debug_id: debugIdOf('заказ-Bj.js') },
      { debug_id: debugIdOf('%E0%A4%A.js') },
    ])
  })

  test('a tab of a build that marked its files brings their ids itself', () => {
    const images = [{ type: 'sourcemap', code_file: `${CDN}old.js`, debug_id: 'its own' }]
    expect(imagesOf({ exception: frames(`${CDN}old.js`), debug_meta: { images } })).toEqual(images)
  })

  test.each([
    ['no frames', { message: 'x' }],
    ['nothing of ours', { exception: frames('https://cdn.example.com/lib.js', 'chrome-extension://abc/_nuxt/') }],
    ['not a script', { exception: frames('/_nuxt/entry.css') }],
    ['rubbish', { exception: { values: [null, 7, { stacktrace: 'x' }, { stacktrace: { frames: [null, {}, 5] } }] } }],
    ['rubbish deeper', { exception: 'x', threads: { values: 'y' }, debug_meta: 3 }],
    ['an address that is no text', { exception: frames(7, null, ['/_nuxt/a.js']) }],
  ])('%s: nothing is added', (_name, fields) => {
    expect(imagesOf(fields)).toBeUndefined()
  })
})

test('в заголовке — DSN пода и его ключ, прочее в нём цело', () => {
  const header = {
    event_id: 'e1',
    dsn: 'https://built@sentry.example.com/1',
    trace: { public_key: 'built', trace_id: 't' },
  }
  const [first, ...rest] = addressed(Buffer.from(`${JSON.stringify(header)}\n{"type":"session"}\n{}`), TO_POD)
    .toString()
    .split('\n')

  expect(JSON.parse(first!)).toEqual({ event_id: 'e1', dsn: DSN, trace: { public_key: 'podkey', trace_id: 't' } })
  expect(rest).toEqual(['{"type":"session"}', '{}'])
})

test.each([
  ['без событий', `${HEAD}{"type":"session"}\n{"sid":"s1"}\n`],
  ['событие — не JSON', `${HEAD}{"type":"event"}\n{битое\n`],
  ['заголовок части — не JSON', `${HEAD}мусор\n${event({})}\n`],
  ['оборван на заголовке', HEAD.trimEnd()],
  ['заголовок — не JSON', 'мусор\n{"type":"session"}\n{}\n'],
  /* Such a length would send the parser backwards, and the server would hang. */
  ['отрицательная длина', `${HEAD}{"type":"attachment","length":-30}\nтело\n`],
  ['длина больше конверта', `${HEAD}{"type":"attachment","length":1e999}\nтело\n`],
])('чужой конверт уходит как есть: %s', (_name, source) => {
  expect(addressed(Buffer.from(source), TO_POD).toString()).toBe(source)
})
