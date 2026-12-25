import { describe, expect, test } from 'bun:test'

import { createSecrets } from '../../src/test/access/secrets.ts'

/* A row per value, keyed `row-0`, `row-1`, … */
const column = (...values: string[]) => ({
  name: 'connections.token',
  tables: ['connections'],
  column: 'token',
  rows: values.map((value, index) => ({ keys: [`row-${index}`], values: [value] })),
})
describe('a value is looked for as an answer carries it', () => {
  test.each<[string, string, string]>([
    ['glued to other text, a key inside an address', '71935:AAH-key', '{"url":"https://example.com/bot71935:AAH-key"}'],
    ['as JSON writes it', 'line one\nline "two"', JSON.stringify({ pem: 'line one\nline "two"' })],
    ['a short one as a word of its own', '71935', '{"code":71935}'],
  ])('%s', (_name, value, text) => {
    expect(createSecrets([column(value)]).find(text, [])).toEqual(['connections.token'])
  })

  test.each<[string, string, string]>([
    ['a short one inside a longer number', '71935', '{"at":1719350}'],
    ['a short one inside a word', 'test', '{"name":"latest"}'],
  ])('%s is not it', (_name, value, text) => {
    expect(createSecrets([column(value)]).find(text, [])).toEqual([])
  })
})

test('what the request has just written is looked for too; null and another table are not the column', () => {
  const secrets = createSecrets([column('old-token-value')])
  const changes = [
    { table: 'connections', before: null, after: { token: 'new-token-value' } },
    { table: 'connections', before: null, after: { token: null } },
    { table: 'users', before: null, after: { token: 'alien-value' } },
  ]
  expect(secrets.find('{"saved":"new-token-value"}', changes)).toEqual(['connections.token'])
  expect(secrets.find('{"saved":"alien-value","other":null}', changes)).toEqual([])
})

test('a written value that two fields of the request carry proves nothing', () => {
  const secrets = createSecrets([column('old-token-value')])
  const changes = [{ table: 'connections', before: null, after: { token: 'sample' } }]
  const answer = '{"name":"sample"}'
  expect(secrets.find(answer, changes, { name: 'sample', token: 'sample' })).toEqual([])
  expect(secrets.find(answer, changes, { token: 'sample' })).toEqual(['connections.token'])
})

test('what the caller holds already is no leak', () => {
  const secrets = createSecrets([column('own-token-value')])
  const answer = '{"token":"own-token-value"}'
  expect(secrets.find(answer, [], undefined, 'session=own-token-value.signed')).toEqual([])
  expect(secrets.find(answer, [], undefined, 'session=other.signed')).toEqual(['connections.token'])
})

test('a column is seen once an answer names a record of it that is not the caller own', () => {
  const secrets = createSecrets([column('first-token', 'second-token')])
  secrets.see(200, '{"id":"row-10"}', '')
  secrets.see(200, '{"id":"row-0"}', 'session=first-token')
  secrets.see(403, '{"url":"/api/connections/row-1"}', 'session=first-token')
  expect(secrets.unseen()).toEqual(['connections.token'])
  secrets.see(200, '{"id":"row-1"}', 'session=first-token')
  expect(secrets.unseen()).toEqual([])
})

test('ids of records standing in a secret column are no secret', () => {
  const secrets = createSecrets([column('c-own', 'hidden-key')], ['c-own'])
  expect(secrets.find('{"id":"c-own"}', [])).toEqual([])
})

test('nothing long enough to be recognised is an error, not silence', () => {
  expect(() => createSecrets([column('12', 'abc')])).toThrow('secrets: nothing to look for in connections.token')
})

test('a quoted answer loses the values, in either writing', () => {
  const secrets = createSecrets([column('tok\nen-value')])
  expect(secrets.hide('refused tok\nen-value: {"key":"tok\\nen-value"}')).toBe('refused …: {"key":"…"}')
})
