import { expect, test } from 'bun:test'

import { STATE_HEADER } from '../../src/realtime/protocol.ts'
import { wholeAnswer } from '../../src/test/inspect/live/proof.ts'

/* From the values of an answer the inspection chooses which rows to touch: a difference would show it one row, «the same» none. */
test.each([
  [undefined, 'travelled'],
  ['whole a1', 'travelled'],
  ['difference a1', 'asked again'],
  ['same a1', 'asked again'],
])('an answer with the state %p: what is looked at has %s', async (state, expected) => {
  const response = {
    headers: (): Record<string, string> => (state === undefined ? {} : { [STATE_HEADER]: state }),
    json: async () => 'travelled',
    url: () => 'http://localhost/api/x',
  }
  expect(await wholeAnswer(response, { get: async () => ({ json: async () => 'asked again' }) })).toBe(expected)
})
