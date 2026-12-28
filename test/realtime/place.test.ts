import { expect, test } from 'bun:test'

import { covers } from '../../src/realtime/place.ts'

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
