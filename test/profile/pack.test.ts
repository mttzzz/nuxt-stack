import { describe, expect, test } from 'bun:test'

import {
  CHAT,
  heldOf,
  type Grid,
  gridOf,
  columnsIn,
  choose,
  LINE,
  type Layout,
  type Measured,
  pack,
  PERSON,
  placesOf,
} from '../../src/profile/pack.ts'

/* A plain generator: the same heights in every run. */
const heightsOf = (seed: number) => {
  let state = seed
  return (): number => {
    state = (state * 16_807) % 2_147_483_647
    return 80 + (state % 320)
  }
}

const tilesOf = (count: number, seed: number): Measured[] => {
  const next = heightsOf(seed)
  return Array.from({ length: count }, (_, at) => {
    const regular = next()
    return {
      id: `s${at}`,
      regular,
      wide: Math.round(regular * 0.8),
      compact: regular + 40,
      isRoomy: at % 4 === 1,
      isWide: at === 0,
      more: 0,
    }
  })
}

/** The columns the width has room for. */
const gridIn = (width: number, things: number): Grid => gridOf(width, columnsIn(width, things))

const idsOf = ({ top, lower, side }: Layout): string[] => [...top, ...lower.flat(), ...(side ?? [])]

const layoutOf = (grid: Grid, count: number, seed: number, hasChat = true): [Layout, Measured[]] => {
  const tiles = tilesOf(count, seed)
  const hero = seed % 2 === 0 ? tiles[0] : undefined
  return [
    pack({
      person: { regular: 220, wide: 180 },
      chat: hasChat ? 300 : undefined,
      hero,
      tiles: hero ? tiles.slice(1) : tiles,
      isLed: !hero,
      grid,
    }),
    tiles,
  ]
}

const WIDTHS = [328, 358, 560, 700, 960, 1200, 1232]
const SEEDS = [1, 2, 3, 4, 5, 6]

describe('columns', () => {
  test('a column is never too narrow, and a small portal does not spread over three', () => {
    expect(WIDTHS.map((width) => columnsIn(width, 9))).toEqual([1, 1, 1, 2, 2, 3, 3])
    expect(columnsIn(1920, 2)).toBe(2)
    expect(gridOf(1920, 3).unit).toBe(400)
  })
})

describe('the composition', () => {
  test('everything is placed exactly once, also past the tiles that are tried in every way', () => {
    for (const width of WIDTHS)
      for (const count of [0, 1, 2, 4, 9, 13])
        for (const seed of SEEDS)
          for (const hasChat of [true, false]) {
            const [layout, tiles] = layoutOf(gridIn(width, count + 1), count, seed, hasChat)
            const expected = [PERSON, ...(hasChat ? [CHAT] : []), ...tiles.map(({ id }) => id)]
            expect([width, count, seed, idsOf(layout).toSorted()]).toEqual([width, count, seed, expected.toSorted()])
          }
  })

  /* One huge tile first: a single wide column is the cheapest way for those that are tried, and there is none for the rest. */
  test('no tile is lost when one wide column would suit the tried ones', () => {
    const tiles = [1092, 103, 104, 361, 110, 85, 102, 97, 124, 82, 337].map((regular, at) => ({
      id: `s${at}`,
      regular,
      wide: Math.round(regular * 0.8),
      compact: regular,
      isRoomy: false,
      isWide: true,
      more: 0,
    }))
    for (const isLed of [true, false]) {
      const layout = pack({
        person: { regular: 478, wide: 478 },
        chat: undefined,
        hero: undefined,
        tiles,
        isLed,
        grid: gridIn(1232, tiles.length),
      })
      expect(idsOf(layout)).toHaveLength(tiles.length + 1)
    }
  })

  test('nothing lies on anything and nothing goes past the board', () => {
    for (const width of WIDTHS)
      for (const count of [1, 3, 6, 13])
        for (const seed of SEEDS) {
          const grid = gridIn(width, count + 1)
          const [layout, tiles] = layoutOf(grid, count, seed)
          const heights = new Map(tiles.map(({ id, regular }) => [id, regular]))
          const height = (id: string): number => heights.get(id) ?? 200
          const {
            places,
            width: board,
            height: total,
          } = placesOf(
            layout,
            grid,
            height,
            heldOf(layout, grid, height, (id) => (id === CHAT ? 200 : 72)),
          )
          const boxes = [...places].map(([id, place]) => ({ id, ...place }))
          for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(height(box.id))
          expect(board).toBeLessThanOrEqual(width)
          for (const box of boxes) {
            expect(box.left + box.width).toBeLessThanOrEqual(board)
            expect(box.top + box.height).toBeLessThanOrEqual(total)
          }
          for (const one of boxes)
            for (const other of boxes) {
              const isApart =
                one === other ||
                one.left + one.width <= other.left ||
                other.left + other.width <= one.left ||
                one.top + one.height <= other.top ||
                other.top + other.height <= one.top
              expect([width, count, seed, one.id, other.id, isApart]).toEqual([
                width,
                count,
                seed,
                one.id,
                other.id,
                true,
              ])
            }
        }
  })

  test('the head stands first and the chat starts the column beside it', () => {
    const [layout] = layoutOf(gridIn(1232, 8), 7, 2)
    expect(layout.columns).toBe(3)
    expect(layout.top[0]).toBe(PERSON)
    expect(layout.topSize).toBe('wide')
    expect(layout.side?.[0]).toBe(CHAT)
  })

  test('a phone sets two in a row, only those a half of it is enough for', () => {
    for (const seed of SEEDS) {
      const [layout, tiles] = layoutOf(gridIn(358, 9), 8, seed)
      expect(layout.lowerSize).toBe('compact')
      expect(layout.lower).toHaveLength(2)
      const roomy = new Set(tiles.filter(({ isRoomy }) => isRoomy).map(({ id }) => id))
      expect(layout.lower.flat().filter((id) => roomy.has(id))).toEqual([])
    }
  })

  test('one column: the chat stands after the first, and after the second too when that one asks beside the main one', () => {
    const tiles = tilesOf(5, 2)
    const topOf = (isSecondAsking: boolean, hero?: Measured): string[] =>
      pack({
        person: { regular: 220, wide: 180 },
        chat: 300,
        hero,
        tiles: hero ? tiles.slice(1) : tiles,
        isLed: !hero,
        isSecondAsking,
        grid: gridIn(358, 6),
      }).top.slice(0, 4)
    for (const hero of [tiles[0], undefined]) {
      expect(topOf(false, hero).slice(0, 3)).toEqual([PERSON, 's0', CHAT])
      expect(topOf(true, hero)).toEqual([PERSON, 's0', 's1', CHAT])
    }
  })

  test('the narrowest phone does not set two in a row', () => {
    expect(layoutOf(gridIn(296, 9), 8, 1)[0].lower).toEqual([])
  })

  test('the empty room under two columns of equal tiles is none', () => {
    const tiles = tilesOf(4, 1).map((tile) => ({ ...tile, compact: 200, isRoomy: false }))
    const { lower } = pack({
      person: { regular: 200, wide: 200 },
      chat: undefined,
      hero: undefined,
      tiles,
      isLed: false,
      grid: gridIn(358, 5),
    })
    expect(lower.map((column) => column.length)).toEqual([2, 2])
    /* What matters more stands higher. */
    expect(lower[0]![0]).toBe('s0')
  })
})

describe('the edges', () => {
  const grid = gridIn(1232, 6)
  const layout = (lower: string[][], side: string[] | undefined, top = [PERSON]): Layout => ({
    columns: 3,
    top,
    topSize: 'wide',
    lower,
    lowerSize: lower.length === 1 ? 'wide' : 'regular',
    side,
    hole: 0,
  })
  type Heights = Record<string, number>
  const none = (): number => 0
  const place = (of: Layout, heights: Heights, more: Heights = {}, held?: ReadonlyMap<string, number>) => {
    const heightOf = (id: string): number => heights[id]!
    const { places } = placesOf(of, grid, heightOf, held ?? heldOf(of, grid, heightOf, (id) => more[id] ?? 0))
    return (id: string) => places.get(id)!
  }
  const endOf = ({ top, height }: { top: number; height: number }): number => top + height
  const measured = (id: string, height: number, more = 0): Measured => ({
    id,
    regular: height,
    wide: height,
    compact: height,
    isRoomy: false,
    isWide: false,
    more,
  })

  test('columns end on one line whatever their heights', () => {
    for (const [a, b, c] of [
      [168, 168, 274],
      [408, 96, 274],
      [96, 96, 600],
    ] as const) {
      const at = place(layout([['a'], ['b']], [CHAT]), { [PERSON]: 134, a, b, [CHAT]: c })
      expect(new Set(['a', 'b', CHAT].map((id) => endOf(at(id)))).size).toBe(1)
    }
  })

  test('the room of a column goes to the chat, then to those that have more to say, and only the rest to the last one', () => {
    const heights = { [PERSON]: 134, a: 600, [CHAT]: 274, b: 96, c: 96 }
    const of = layout([['a']], [CHAT, 'b', 'c'])
    const chat = place(of, heights, { [CHAT]: 274 })
    expect([chat('b').height, chat('c').height]).toEqual([96, 96])
    const tiles = place(of, heights, { b: 72, c: 48 })
    /* 750 is the line; 252 are to be shared: 48 and 72 of them are filled. */
    expect([tiles(CHAT).height, tiles('b').height]).toEqual([274, 168])
    expect(endOf(tiles('c'))).toBe(750)
  })

  test('the head has no edge to be level with', () => {
    const at = place(layout([], [CHAT]), { [PERSON]: 134, [CHAT]: 274 })
    expect([at(PERSON).height, at(CHAT).height]).toEqual([134, 274])
    const high = place(layout([], ['a']), { [PERSON]: 300, a: 96 })
    expect(high('a').height).toBe(96)
  })

  test('a height that changes later moves the line, never what stands above', () => {
    const of = layout(
      [
        ['a', 'c'],
        ['b', 'd'],
      ],
      [CHAT, 'e'],
    )
    const heights: Heights = { [PERSON]: 134, a: 168, b: 192, c: 168, d: 120, e: 96, [CHAT]: 274 }
    const held = heldOf(of, grid, (id) => heights[id]!, none)
    const before = place(of, heights, {}, held)
    for (const [id, height] of [
      ['c', 240],
      ['c', 96],
      ['d', 216],
      ['e', 72],
    ] as const) {
      const after = place(of, { ...heights, [id]: height }, {}, held)
      for (const other of [PERSON, 'a', 'b', 'c', 'd', 'e', CHAT]) expect(after(other).top).toBe(before(other).top)
      expect(new Set(['c', 'd', 'e'].map((last) => endOf(after(last)))).size).toBe(1)
    }
  })

  test('a thing changed under the hand stays, the columns beside it share the room anew', () => {
    const of = layout([['a', 'b'], ['c']], [CHAT, 'd'])
    const heights: Heights = { [PERSON]: 134, a: 168, b: 168, c: 336, d: 168, [CHAT]: 274 }
    const more = (id: string): number => (id === CHAT ? 274 : 0)
    const heightOf = (id: string): number => heights[id]!
    const held = heldOf(of, grid, heightOf, more)
    const before = place(of, heights, {}, held)
    heights.b = 288
    const after = place(of, heights, {}, heldOf(of, grid, heightOf, more, { held, id: 'b' }))
    expect(after('b').top).toBe(before('b').top)
    /* The chat has taken it, not the tile under it. */
    expect(after('d').height).toBe(before('d').height)
    expect(endOf(after('d'))).toBe(endOf(after('b')))
  })

  test('air under the head takes what no tile under it can fill, and no more than two lines', () => {
    const heights = { [PERSON]: 134, a: 168, b: 168, [CHAT]: 274, c: 168 }
    const airy = place(layout([['a'], ['b']], [CHAT, 'c']), heights)
    expect(airy('a').top).toBe(134 + 48 + 16)
    expect(new Set([airy('a').top, airy('b').top]).size).toBe(1)
    const full = place(layout([['a'], ['b']], [CHAT, 'c']), heights, { a: 192, b: 192 })
    expect(full('a').top).toBe(134 + 16)
    /* One that has much to say does not take the air from the one beside it. */
    const mixed = place(layout([['a'], ['b']], [CHAT, 'c']), heights, { a: 192 })
    expect(mixed('b').top).toBe(134 + 48 + 16)
  })

  test('a pair on a phone ends level too', () => {
    const phone = gridIn(358, 4)
    const of: Layout = {
      columns: 1,
      top: [PERSON, CHAT],
      topSize: 'regular',
      lower: [['a', 'c'], ['b']],
      lowerSize: 'compact',
      side: undefined,
      hole: 0,
    }
    const heights: Heights = { [PERSON]: 200, [CHAT]: 234, a: 96, b: 192, c: 96 }
    const { places } = placesOf(of, phone, (id) => heights[id]!)
    expect(endOf(places.get('b')!)).toBe(endOf(places.get('c')!))
    expect(places.get(CHAT)!.height).toBe(234)
  })

  /* What the ways of standing are judged by. */
  const packed = (width: number, tiles: Measured[], head = 126): Layout =>
    pack({
      person: { regular: head, wide: head },
      chat: 274,
      hero: undefined,
      tiles,
      isLed: false,
      grid: gridIn(width, tiles.length + 1),
    })

  test('two columns: short tiles stay under the head, for the chat beside them has more to show', () => {
    expect(packed(920, [measured('a', 168), measured('b', 168)]).side).toEqual([CHAT])
  })

  test('two columns are taken where three leave a hole, and three where they do not', () => {
    const chosen = (tiles: Measured[]): number =>
      choose(columnsIn(1232, tiles.length + 1), (most) =>
        pack({
          person: { regular: 190, wide: 134 },
          chat: 274,
          hero: undefined,
          tiles,
          isLed: false,
          grid: gridOf(1232, most),
        }),
      ).most
    /* A new person: a request, and one device beside it with nothing to add. */
    expect(chosen([measured('call', 240), measured('device', 120)])).toBe(2)
    expect(chosen([measured('call', 240), measured('device', 120, LINE * 5)])).toBe(3)
    expect(chosen([measured('a', 168), measured('b', 168)])).toBe(3)
    /* What the grid has added to a tile is seen as empty with the rest: 176 px of words in 240. */
    const loose = { ...measured('b', 192), loose: 16 }
    expect(chosen([measured('a', 240), loose])).toBe(2)
  })

  test('a pair on a phone is there to make the page shorter: not beside a hole that costs more than it saves', () => {
    const lowerOf = (...heights: number[]): string[][] =>
      packed(
        358,
        heights.map((height, at) => ({ ...measured(`s${at}`, height), regular: height * 0.75 })),
      ).lower
    expect(lowerOf(192, 192).map((ids) => ids.length)).toEqual([1, 1])
    expect(lowerOf(264, 120)).toEqual([])
    /* More than a line is seen whole: 70 px of emptiness are not worth the few the pair saves. */
    const uneven = [
      { ...measured('a', 198), regular: 170 },
      { ...measured('b', 128), regular: 124 },
    ]
    expect(packed(540, uneven).lower).toEqual([])
    /* The third stands at the full width: the two are a pair. */
    expect(lowerOf(192, 192, 96).flat()).toHaveLength(2)
  })

  test('nothing is higher than what it says where another way has no hole', () => {
    /* The end of a column goes to the tile that can fill it. */
    const of = packed(1232, [measured('a', 240), measured('b', 120), measured('c', 120, LINE * 6)])
    expect(of.hole).toBe(0)
  })
})
