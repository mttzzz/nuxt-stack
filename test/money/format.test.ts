import { expect, test } from 'bun:test'

import { formatByn } from '../../src/money/index.ts'

test.each([
  ['1500.50', '1 500,50 BYN'],
  ['1500.00', '1 500 BYN'],
  [1_234_567.8, '1 234 567,80 BYN'],
  [0.1 + 0.2, '0,30 BYN'],
  [2.999999999, '3 BYN'],
  [-12.5, '-12,50 BYN'],
  [-0.001, '0 BYN'],
  [0, '0 BYN'],
  [null, '—'],
  [undefined, '—'],
])('%p → %s, и строка внутри суммы не рвётся', (value, text) => {
  expect(formatByn(value)).toBe(text.replaceAll(' ', '\u00A0'))
})
