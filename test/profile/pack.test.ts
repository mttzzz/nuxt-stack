import { describe, expect, test } from 'bun:test'

import {
  CHAT,
  floorsOf,
  type Grid,
  gridOf,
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
    }
  })
}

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
    expect(WIDTHS.map((width) => gridOf(width, 9).most)).toEqual([1, 1, 1, 2, 2, 3, 3])
    expect(gridOf(1920, 2).most).toBe(2)
    expect(gridOf(1920, 9).unit).toBe(400)
  })
})

describe('the composition', () => {
  test('everything is placed exactly once, also past the tiles that are tried in every way', () => {
    for (const width of WIDTHS)
      for (const count of [0, 1, 2, 4, 9, 13])
        for (const seed of SEEDS)
          for (const hasChat of [true, false]) {
            const [layout, tiles] = layoutOf(gridOf(width, count + 1), count, seed, hasChat)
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
    }))
    for (const isLed of [true, false]) {
      const layout = pack({
        person: { regular: 478, wide: 478 },
        chat: undefined,
        hero: undefined,
        tiles,
        isLed,
        grid: gridOf(1232, tiles.length),
      })
      expect(idsOf(layout)).toHaveLength(tiles.length + 1)
    }
  })

  test('nothing lies on anything and nothing goes past the board', () => {
    for (const width of WIDTHS)
      for (const count of [1, 3, 6, 13])
        for (const seed of SEEDS) {
          const grid = gridOf(width, count + 1)
          const [layout, tiles] = layoutOf(grid, count, seed)
          const heights = new Map(tiles.map(({ id, regular }) => [id, regular]))
          const height = (id: string): number => heights.get(id) ?? 200
          const { places, width: board, height: total } = placesOf(layout, grid, height, floorsOf(layout, grid, height))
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
    const [layout] = layoutOf(gridOf(1232, 8), 7, 2)
    expect(layout.columns).toBe(3)
    expect(layout.top[0]).toBe(PERSON)
    expect(layout.topSize).toBe('wide')
    expect(layout.side?.[0]).toBe(CHAT)
  })

  test('a phone sets two in a row, only those a half of it is enough for', () => {
    for (const seed of SEEDS) {
      const [layout, tiles] = layoutOf(gridOf(358, 9), 8, seed)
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
        grid: gridOf(358, 6),
      }).top.slice(0, 4)
    for (const hero of [tiles[0], undefined]) {
      expect(topOf(false, hero).slice(0, 3)).toEqual([PERSON, 's0', CHAT])
      expect(topOf(true, hero)).toEqual([PERSON, 's0', 's1', CHAT])
    }
  })

  test('the narrowest phone does not set two in a row', () => {
    expect(layoutOf(gridOf(296, 9), 8, 1)[0].lower).toEqual([])
  })

  test('the empty room under two columns of equal tiles is none', () => {
    const tiles = tilesOf(4, 1).map((tile) => ({ ...tile, compact: 200, isRoomy: false }))
    const { lower } = pack({
      person: { regular: 200, wide: 200 },
      chat: undefined,
      hero: undefined,
      tiles,
      isLed: false,
      grid: gridOf(358, 5),
    })
    expect(lower.map((column) => column.length)).toEqual([2, 2])
    /* What matters more stands higher. */
    expect(lower[0]![0]).toBe('s0')
  })
})

describe('the edges', () => {
  const grid = gridOf(1232, 6)
  const layout = (lower: string[][], side: string[] | undefined, top = [PERSON]): Layout => ({
    columns: 3,
    top,
    topSize: 'wide',
    lower,
    lowerSize: lower.length === 1 ? 'wide' : 'regular',
    side,
  })
  const place = (of: Layout, heights: Record<string, number>, floors?: ReadonlyMap<string, number>) => {
    const heightOf = (id: string): number => heights[id]!
    const { places } = placesOf(of, grid, heightOf, floors ?? floorsOf(of, grid, heightOf))
    return (id: string) => places.get(id)!
  }
  const endOf = ({ top, height }: { top: number; height: number }): number => top + height

  test('the chat goes down to the line of the tiles, and tiles that nearly agree are one row', () => {
    const at = place(layout([['a'], ['b']], [CHAT]), { [PERSON]: 134, a: 166, b: 168, [CHAT]: 274 })
    expect([at('a').height, at('b').height]).toEqual([168, 168])
    expect(endOf(at(CHAT))).toBe(endOf(at('a')))
  })

  test('a longer column beside takes the tiles down with it', () => {
    const at = place(layout([['a', 'c'], ['b']], [CHAT, 'd']), {
      [PERSON]: 180,
      a: 100,
      b: 232,
      c: 100,
      d: 168,
      [CHAT]: 274,
    })
    expect([endOf(at('c')), endOf(at('b'))]).toEqual([458, 458])
    /* Not a row: one goes on where the other ends. */
    expect(at('a').height).toBe(100)
    expect([at(CHAT).height, endOf(at('d'))]).toEqual([274, 458])
  })

  test('a row of tiles that nearly agree is level also when more tiles stand under it', () => {
    const at = place(
      layout(
        [
          ['a', 'c'],
          ['b', 'd'],
        ],
        undefined,
      ),
      { [PERSON]: 100, a: 160, b: 170, c: 120, d: 200 },
    )
    expect([at('a').height, at('b').height]).toEqual([170, 170])
    expect(at('c').top).toBe(at('d').top)
  })

  test('tiles that differ much keep their heights, only the ends are level', () => {
    const at = place(
      layout(
        [
          ['a', 'c'],
          ['b', 'd'],
        ],
        undefined,
      ),
      { [PERSON]: 100, a: 100, b: 180, c: 180, d: 90 },
    )
    expect([at('a').height, at('b').height]).toEqual([100, 180])
    expect(endOf(at('c'))).toBe(endOf(at('d')))
  })

  test('a hole is not made: a tile much too short ends where its content does', () => {
    const at = place(layout([['a'], ['b']], undefined), { [PERSON]: 100, a: 400, b: 100 })
    expect(at('b').height).toBe(100)
  })

  test('two columns: short tiles stay under the head, the chat beside them takes the rest', () => {
    const wide = gridOf(920, 3)
    const tile = (id: string, regular: number): Measured => ({
      id,
      regular,
      wide: regular,
      compact: regular,
      isRoomy: false,
      isWide: false,
    })
    const heights: Record<string, number> = { [PERSON]: 126, a: 166, b: 168, [CHAT]: 274 }
    const heightOf = (id: string): number => heights[id]!
    const of = pack({
      person: { regular: 126, wide: 126 },
      chat: 274,
      hero: undefined,
      tiles: [tile('a', 166), tile('b', 168)],
      isLed: false,
      grid: wide,
    })
    const { places } = placesOf(of, wide, heightOf, floorsOf(of, wide, heightOf))
    expect(of.side).toEqual([CHAT])
    expect(endOf(places.get(CHAT)!)).toBe(endOf(places.get('b')!))
    expect(places.get('b')!.height).toBe(168)
  })

  test('the head has no edge, and a chat with no tile beside it keeps its own height or goes to the end of the head', () => {
    const short = place(layout([], [CHAT]), { [PERSON]: 134, [CHAT]: 274 })
    expect([short(PERSON).height, short(CHAT).height]).toEqual([134, 274])
  })

  test('a height that changes later moves the ends, never what stands above', () => {
    const of = layout(
      [
        ['a', 'c'],
        ['b', 'd'],
      ],
      [CHAT, 'e'],
    )
    const heights: Record<string, number> = { [PERSON]: 134, a: 160, b: 170, c: 150, d: 120, e: 100, [CHAT]: 274 }
    const floors = floorsOf(of, grid, (id) => heights[id]!)
    const before = place(of, heights, floors)
    for (const [id, height] of [
      ['c', 220],
      ['c', 90],
      ['d', 200],
      ['e', 60],
    ] as const) {
      const after = place(of, { ...heights, [id]: height }, floors)
      for (const other of [PERSON, 'a', 'b', 'c', 'd', 'e', CHAT]) expect(after(other).top).toBe(before(other).top)
      expect(new Set(['c', 'd', 'e'].map((last) => endOf(after(last)))).size).toBe(1)
    }
  })

  test('a pair on a phone ends level too', () => {
    const phone = gridOf(358, 4)
    const of: Layout = {
      columns: 1,
      top: [PERSON, CHAT],
      topSize: 'regular',
      lower: [['a', 'c'], ['b']],
      lowerSize: 'compact',
      side: undefined,
    }
    const heights: Record<string, number> = { [PERSON]: 200, [CHAT]: 234, a: 100, b: 180, c: 100 }
    const heightOf = (id: string): number => heights[id]!
    const { places } = placesOf(of, phone, heightOf, floorsOf(of, phone, heightOf))
    expect(endOf(places.get('b')!)).toBe(endOf(places.get('c')!))
    expect(places.get(CHAT)!.height).toBe(234)
  })
})
