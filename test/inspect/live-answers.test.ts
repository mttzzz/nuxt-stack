import { describe, expect, test } from 'bun:test'

import { readStill } from '../../src/test/inspect/live/answers.ts'

/* What an answer differs by between two reads is left out when a change is looked for. */

/** An answer with a time of whole seconds and a new signature at every read; `later`: seconds from now. */
function answer(titles: readonly string[], later = 0): string {
  const at = Math.floor(Date.now() / 1000) + later
  const rows = titles.map((title, id) => ({ id, title, file: `/files/${String(id)}?sign=${crypto.randomUUID()}` }))
  return JSON.stringify({ at, rows })
}

describe('an answer that differs at each read', () => {
  test('is no news while its rows are the same, and a changed value or another row is', async () => {
    const still = await readStill(async () => [answer(['one', 'two'])])

    expect(still.isBlind).toBe(false)
    expect(still.changedIn([answer(['one', 'two'], 60)])).toBe(-1)
    expect(still.changedIn([answer(['one', 'onx'])])).toBe(0)
    expect(still.changedIn([answer(['one', 'two', 'three'])])).toBe(0)
  })

  test('with nothing that stays says nothing', async () => {
    const still = await readStill(async () => [`rendered ${crypto.randomUUID()}`])

    expect(still.isBlind).toBe(true)
  })
})
