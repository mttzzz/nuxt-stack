import { expect, test } from 'bun:test'

import { pauseOf } from '../../src/sentry/runtime/utils/pause.ts'

test.each<[string, number, Record<string, string>, number | undefined]>([
  ['taken', 200, {}, undefined],
  ['refused for good', 403, {}, undefined],
  ['too many, without a word', 429, {}, 60],
  ['too many, seconds', 429, { 'retry-after': '120' }, 120],
  ['a date that has passed', 503, { 'retry-after': 'Thu, 01 Jan 1970 00:00:00 GMT' }, undefined],
  [
    'limits of errors and of everything',
    429,
    { 'x-sentry-rate-limits': '30:error;transaction:key, 90::organization' },
    90,
  ],
  ['a limit without a number', 429, { 'x-sentry-rate-limits': 'soon:error' }, 60],
  ['limits of other things: errors go on', 200, { 'x-sentry-rate-limits': '2700:transaction;session:key' }, undefined],
])('%s', (_name, status, headers, pause) => {
  expect(pauseOf(status, new Headers(headers))).toBe(pause)
})

test('until a date', () => {
  const headers = new Headers({ 'retry-after': new Date(Date.now() + 90_000).toUTCString() })
  expect(pauseOf(429, headers)).toBeWithin(88, 91)
})
