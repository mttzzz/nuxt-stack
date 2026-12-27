import { describe, expect, test } from 'bun:test'

import { CHAT, type Grid, gridOf, type Layout, type Measured, pack, PERSON, placesOf } from '../../src/profile/pack.ts'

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
          const { places, width: board, height: total } = placesOf(layout, grid, height)
          const boxes = [...places].map(([id, place]) => ({ id, ...place, height: height(id) }))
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
