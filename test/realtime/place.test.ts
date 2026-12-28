import { expect, test } from 'bun:test'

import { covers, isBefore } from '../../src/realtime/place.ts'

/* A snapshot is `xmin:xmax:open,open`. */

test('the 103rd was opened first and committed last: a run that has seen the 105th has not seen it', () => {
  const run = '7:103:106:103'
  expect(covers(run, '7:105')).toBe(true)
  expect(covers(run, '7:103')).toBe(false)
  expect(covers(run, '7:103,105')).toBe(false)
  expect(covers('7:106:106:', '7:103,105')).toBe(true)
})

test('what began after the snapshot is not seen, whatever stays open somewhere else', () => {
  expect(covers('7:50:106:50', '7:106')).toBe(false)
  expect(covers('7:50:106:50', '7:104,105')).toBe(true)
})

test('too many to name: only when nothing below the last of them was open', () => {
  expect(covers('7:106:110:', '7:<105')).toBe(true)
  expect(covers('7:105:110:105', '7:<105')).toBe(false)
  expect(covers('7:50:110:50', '7:<105')).toBe(false)
})

test('the numbers of another server mean nothing, nor does what is no place', () => {
  expect(covers('8:900:900:', '7:105')).toBe(false)
  for (const wrong of ['', '7', '7:', '7:x', '105']) expect(covers('7:900:900:', wrong)).toBe(false)
  expect(covers('', '7:105')).toBe(false)
})

test.each([
  ['7:101:101:', '7:102:102:', true],
  ['7:102:102:', '7:101:101:', false],
  ['7:101:101:', '7:101:101:', false],
  /* A transaction that was open has ended, and none has begun. */
  ['7:99:106:99', '7:100:106:', true],
  ['7:99:106:99,103', '7:99:106:99', true],
  ['7:99:106:99', '7:99:106:99,103', false],
  /* As numbers, not as text. */
  ['7:999:999:', '7:1000:1000:', true],
  /* After a failover nothing is known. */
  ['7:101:101:', '8:102:102:', false],
  ['7:x:y:', '7:102:102:', false],
])('%s before %s: %p', (one, other, isIt) => {
  expect(isBefore(one, other)).toBe(isIt)
})
