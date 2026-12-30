import { describe, expect, test } from 'bun:test'

import { addressed } from '../../src/sentry/runtime/utils/envelope.ts'

const USER = { id: 'u1', ip_address: '203.0.113.7' }
const DSN = 'https://podkey@errors.example.com/7'
const TO_POD = { user: USER, dsn: DSN, key: 'podkey' }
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
