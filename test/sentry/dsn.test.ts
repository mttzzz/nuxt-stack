import { afterEach, expect, spyOn, test } from 'bun:test'

import { podDsn } from '../../src/sentry/runtime/utils/dsn.ts'

const BUILT = 'https://built@sentry.example.com/1'
const said = spyOn(console, 'error').mockImplementation(() => {})

afterEach(() => {
  said.mockClear()
})

test.each([
  'http://pod@10.0.0.7:8080/3',
  'https://pod@errors.example.com/3',
  'https://pod:secret@errors.example.com/prefix/3',
  '  https://pod@errors.example.com/3\n',
])('DSN пода годится: %j', (asked) => {
  expect(podDsn(asked, BUILT)).toBe(asked.trim())
  expect(said).not.toHaveBeenCalled()
})

test.each([undefined, '', ' '])('переменной нет: %j — адрес сборки, молча', (asked) => {
  expect(podDsn(asked, BUILT)).toBe(BUILT)
  expect(said).not.toHaveBeenCalled()
})

test.each([
  'errors.example.com',
  'https://errors.example.com/3',
  'https://pod@errors.example.com',
  'https://pod@errors.example.com/',
  'https://pod@errors.example.com/3/',
  'https://pod@errors.example.com/my-app',
  'https://po-d@errors.example.com/3',
  'ftp://pod@errors.example.com/3',
])('не DSN: %s — адрес сборки, и об этом сказано без самого значения', (asked) => {
  expect(podDsn(asked, BUILT)).toBe(BUILT)
  expect(said).toHaveBeenCalledTimes(1)
  expect(String(said.mock.calls[0])).toContain('SENTRY_DSN')
  expect(String(said.mock.calls[0])).not.toContain(asked)
})
