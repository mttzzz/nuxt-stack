import { describe, expect, test } from 'bun:test'

import {
  applied,
  type Difference,
  differenceOf,
  merged,
  printOf,
  stateOf,
  textOf,
} from '../../src/realtime/difference.ts'

/* The same numbers in every run: a red one can be looked at again. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

function makerOf(random: () => number) {
  const below = (n: number): number => Math.floor(random() * n)
  const pick = <One>(list: readonly One[]): One => list[below(list.length)]!
  const word = (): string =>
    pick([
      '',
      'a',
      'Заявка №',
      '"\\\n',
      '\u2028',
      '\uD800',
      '😀',
      '__proto__',
      'x'.repeat(below(80)),
      String(below(1e6)),
    ])
  const scalar = (): Json =>
    pick<() => Json>([word, () => below(1e9), () => random() * 1e-7, () => -0, () => null, () => random() < 0.5])()
  const key = (): string => pick(['b', 'a', '10', '2', 'имя', '"', '__proto__', '', 'state', 'total'])
  const fields = (n: number, depth: number): { [key: string]: Json } =>
    /* oxlint-disable-next-line no-use-before-define -- the two call each other */
    Object.fromEntries(Array.from({ length: n }, () => [key(), value(depth)]))
  const value = (depth = 0): Json => {
    const kind = depth > 2 ? 0 : below(6)
    if (kind === 4) return Array.from({ length: below(4) }, () => value(depth + 1))
    if (kind === 5) return fields(below(4), depth + 1)
    return scalar()
  }
  const row = (): Json => {
    const id = pick<() => { [key: string]: Json }>([
      () => ({ id: below(30) }),
      () => ({ id: String(below(30)) }),
      () => ({ id: null }),
      () => ({}),
    ])()
    return random() < 0.03 ? [value(1), value(1)] : { ...id, ...fields(1 + below(4), 1) }
  }
  const rows = (): Json[] => Array.from({ length: below(30) }, row)
  const changedRows = (list: readonly Json[]): Json[] => {
    const next = [...list]
    for (let times = below(5); times > 0; times -= 1) {
      const at = below(next.length + 1)
      pick([
        () => next.splice(at, 0, row()),
        () => next.splice(at, 1),
        () => next.splice(at, 1, row()),
        () => next.splice(below(next.length + 1), 0, ...next.splice(at, 1)),
        () => at < next.length && next.push(next[at]!),
        () => next.push(...next.splice(0).toReversed()),
        () => next.splice(at, 0, scalar()),
      ])()
    }
    return next
  }
  const answer = (): Json =>
    pick<() => Json>([
      rows,
      () => ({ rows: rows(), total: below(9) }),
      () => ({ ...fields(3, 0), items: rows(), 5: rows() }),
      () => fields(5, 0),
    ])()
  function changed(former: Json): Json {
    if (random() < 0.05) return answer()
    if (Array.isArray(former)) return changedRows(former)
    const entries = Object.entries(former as { [key: string]: Json }).flatMap(([name, one]): [string, Json][] => {
      if (random() < 0.05) return []
      if (Array.isArray(one)) return [[name, changedRows(one)]]
      return [[name, random() < 0.2 ? value() : one]]
    })
    if (random() < 0.1) entries.push([key(), value()])
    if (random() < 0.1) entries.reverse()
    return Object.fromEntries(entries)
  }
  return { answer, changed, row, rows, below }
}

/** As it goes: the server knows of the former answer its hashes alone, the tab has the text and gets a text. */
function travel(former: Json, next: Json): { text: string; way: 'difference' | 'whole' } {
  const text = differenceOf(printOf(stateOf(former)!), stateOf(next)!)
  if (text === undefined) return { text: textOf(stateOf(next)!), way: 'whole' }
  const held = stateOf(JSON.parse(JSON.stringify(former)))!
  const built = applied(held, JSON.parse(text) as Difference)
  if (!built) throw new Error(`refused: ${JSON.stringify(former)} -> ${JSON.stringify(next)}`)
  return { text: textOf(built), way: 'difference' }
}

describe('thousands of random answers', () => {
  test('what the tab builds is the whole answer, byte for byte', () => {
    let differences = 0
    for (let seed = 1; seed <= 20_000; seed += 1) {
      const make = makerOf(seeded(seed))
      const former = make.answer()
      const next = make.changed(former)
      const { text, way } = travel(former, next)
      if (text !== JSON.stringify(next)) expect({ seed, text }).toEqual({ seed, text: JSON.stringify(next) })
      if (way === 'difference') differences += 1
    }
    /* Otherwise the test has looked at whole answers only. */
    expect(differences).toBeGreaterThan(8000)
  })

  test('a difference applied to another state is refused, a spoiled one too', () => {
    for (let seed = 1; seed <= 3000; seed += 1) {
      const make = makerOf(seeded(seed))
      const former = { rows: Array.from({ length: 20 }, make.row), total: 1 }
      const next = make.changed(former)
      const text = differenceOf(printOf(stateOf(former)!), stateOf(next)!)
      if (text === undefined) continue
      const difference = JSON.parse(text) as Difference
      const other = stateOf(make.changed(former))!
      if (other.name !== difference.from) expect(applied(other, difference)).toBeUndefined()
      /* The same name on what is not the same: a hash that was not looked at. */
      const spoiled = applied({ ...other, name: difference.from }, difference)
      if (spoiled) expect(textOf(spoiled)).toBe(JSON.stringify(next))
    }
  })

  test('`merged` is the state of the spread', () => {
    for (let seed = 1; seed <= 3000; seed += 1) {
      const make = makerOf(seeded(seed))
      const shared = { rows: make.rows(), total: make.below(5), 7: 'seven' }
      const own = { unread: [1, make.below(9)], 3: 'three', ...(make.below(2) === 0 && { total: 'mine' }) }
      const state = merged(stateOf(shared)!, stateOf(own)!)
      const whole = { ...shared, ...own }
      expect(textOf(state)).toBe(JSON.stringify(whole))
      expect(state.name).toBe(stateOf(whole)!.name)
    }
  })
})

const list = (n: number, change?: number) => ({
  rows: Array.from({ length: n }, (_, id) => ({
    id,
    title: `Заявка ${String(id)}`,
    note: 'x'.repeat(100),
    rev: id === change ? 1 : 0,
  })),
  total: n,
})
const between = (former: object, next: object) => {
  const text = differenceOf(printOf(stateOf(former)!), stateOf(next)!)
  return text === undefined ? undefined : (JSON.parse(text) as Difference)
}

describe('what travels', () => {
  test('one changed row of fifty: that row', () => {
    expect(between(list(50), list(50, 20))!.changed).toEqual([
      ['rows', { places: [0, 20, -1, 1, 21, 29], rows: [list(50, 20).rows[20]!] }],
    ])
  })
  test('a new order: no row', () => {
    const { rows, total } = list(50)
    const next = { rows: [rows[30]!, ...rows.filter(({ id }) => id !== 30)], total }
    expect(between(list(50), next)!.changed).toEqual([['rows', { places: [30, 1, 0, 30, 31, 19], rows: [] }]])
  })
  test('a new row before two former ones is not joined with them', () => {
    const { rows, total } = list(10)
    const [added] = list(1, 0).rows
    const next = { rows: [added!, ...rows.slice(0, 5), ...rows.slice(7)], total }
    expect(travel(list(10), next)).toEqual({ text: JSON.stringify(next), way: 'difference' })
  })
  test('a difference as long as the answer is not made', () => {
    expect(between(list(5), { rows: list(5).rows.map((row) => ({ ...row, rev: 9 })), total: 5 })).toBeUndefined()
  })
  test('the names of rows are of their content: the print holds nothing else', () => {
    expect(JSON.stringify([...printOf(stateOf(list(3))!).pieces.values()].map((one) => Object.keys(one)))).toBe(
      '[["hash","rows"],["hash"]]',
    )
  })
})

describe('what is no answer of ours', () => {
  const states: [string, unknown][] = [
    ['a stream', new ReadableStream()],
    ['a file', new Blob(['x'])],
    ['an answer', new Response('x')],
    ['bytes', new Uint8Array(3)],
    ['a text', 'text'],
    ['nothing', null],
    ['an object with a voice of its own', { toJSON: () => ({ a: 1 }) }],
    [
      'an instance',
      new (class Row {
        id = 1
      })(),
    ],
  ]
  test.each(states)('%s', (_name, answer) => {
    expect(stateOf(answer)).toBeUndefined()
  })
  test('dates, `undefined` and holes are written as JSON writes them', () => {
    const at = new Date(0)
    for (const answer of [
      { at, no: undefined, list: [at, undefined], rows: [{ at, no: undefined }] },
      [at],
      Array.of<unknown>(1).concat(Array(1)),
      Array.of<unknown>({ a: 1 }).concat(Array(2)),
      {},
      [],
    ]) {
      const state = stateOf(answer)!
      expect(textOf(state)).toBe(JSON.stringify(answer))
      expect(stateOf(JSON.parse(textOf(state)))!.name).toBe(state.name)
    }
  })
})
