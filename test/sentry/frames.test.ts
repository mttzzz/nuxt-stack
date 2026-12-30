import { expect, test } from 'bun:test'

import { framesOf } from '../../src/sentry/runtime/utils/frames.ts'

/* Stacks as the engines write them; the expected frames are those of the Sentry SDK. Firefox is known only from here: the tests have no such
   browser. */

const FILE = 'https://app.example.com/_nuxt/BjX1a.js'
type Row = [name: string, file: string, line?: number, column?: number]
const rows = (stack: string): Row[] =>
  framesOf(stack).map(({ function: name = '', filename = '', lineno, colno }) =>
    lineno === undefined ? [name, filename] : [name, filename, lineno, colno!],
  )

test.each<[string, string[], Row[]]>([
  [
    'Chromium',
    [
      'RangeError: no such page: https://app.example.com/orders:1:2',
      `    at Order.pay (${FILE}:9:120)`,
      `    at new Order (${FILE}:9:80)`,
      '    at Array.forEach (<anonymous>)',
      `    at async save (${FILE}:3:7)`,
      `    at Object.get [as code] (${FILE}:2:5)`,
      '    at async Promise.all (index 0)',
      `    at async ${FILE}:1:44`,
      `    at ${FILE}:1:2`,
      '    at undefined:3:12',
      '    at https://app.example.com/(group)/page:1:2',
    ],
    [
      ['?', 'https://app.example.com/(group)/page', 1, 2],
      ['?', 'undefined', 3, 12],
      ['?', FILE, 1, 2],
      ['?', FILE, 1, 44],
      ['async Promise.all', 'index 0'],
      ['Object.get [as code]', FILE, 2, 5],
      ['async save', FILE, 3, 7],
      ['Array.forEach', '<anonymous>'],
      ['new Order', FILE, 9, 80],
      ['Order.pay', FILE, 9, 120],
    ],
  ],
  ['Chromium, evaluated code', [`    at eval (eval at run (${FILE}:4:5), <anonymous>:1:1)`], [['eval', FILE, 4, 5]]],
  [
    'WebKit',
    [`pay@${FILE}:9:120`, 'forEach@[native code]', `@${FILE}:3:7`, `${FILE}:1:2`, `global code@${FILE}:1:1`],
    [
      ['global code', FILE, 1, 1],
      ['?', FILE, 1, 2],
      ['?', FILE, 3, 7],
      ['forEach', '[native code]'],
      ['pay', FILE, 9, 120],
    ],
  ],
  [
    'Firefox',
    [`pay@${FILE}:9:120`, `async*save@${FILE}:3:7`, `setup/<@${FILE}:2:5`, `promise callback*run@${FILE}:1:9`, ''],
    [
      ['promise callback*run', FILE, 1, 9],
      ['setup/<', FILE, 2, 5],
      ['async*save', FILE, 3, 7],
      ['pay', FILE, 9, 120],
    ],
  ],
  [
    'extensions of Chromium, and of Safari in its other way',
    ['    at fill (chrome-extension://abc/content.js:1:2)', '    at fill@safari-extension:(//abc/content.js:1:2)'],
    [
      ['fill', 'safari-extension://abc/content.js', 1, 2],
      ['fill', 'chrome-extension://abc/content.js', 1, 2],
    ],
  ],
  [
    'extensions of Safari and Firefox',
    ['fill@moz-extension://abc/content.js:1:2', 'fill@safari-web-extension://abc/content.js:1:2'],
    [
      ['fill', 'safari-web-extension://abc/content.js', 1, 2],
      ['fill', 'moz-extension://abc/content.js', 1, 2],
    ],
  ],
])('%s', (_name, lines, expected) => {
  expect(rows(lines.join('\n'))).toEqual(expected)
})

test('lines of the message are no frames, whatever they look like', () => {
  const message = [
    "RangeError: select created_at at time zone 'UTC'",
    "    at time zone 'UTC'",
    'from orders',
    `pay@${FILE}:1:1`,
  ]
  expect(rows([...message, `    at save (${FILE}:3:7)`].join('\n'))).toEqual([['save', FILE, 3, 7]])
  expect(rows(message.slice(0, 3).join('\n'))).toEqual([])
})

test('fifty frames at most, the ones nearest to the failure', () => {
  const lines = Array.from({ length: 80 }, (_item, index) => `    at f${index} (${FILE}:1:${index + 1})`)
  const frames = rows(lines.join('\n'))

  expect(frames).toHaveLength(50)
  expect(frames.at(-1)?.[0]).toBe('f0')
})

test('a very long line does not hold the tab', () => {
  const startedAt = performance.now()
  framesOf(`    at ${'a (b '.repeat(100_000)}`)
  framesOf('a@b('.repeat(100_000))
  expect(performance.now() - startedAt).toBeLessThan(500)
})

test.each([undefined, 7, {}, ''])('no stack: %p', (stack) => {
  expect(framesOf(stack)).toEqual([])
})
