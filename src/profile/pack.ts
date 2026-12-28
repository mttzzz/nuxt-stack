/* THE COMPOSITION. The main column holds the head and the hero, wide, and splits in two under them; the column beside it starts with the
   chat. A tile is as high as its content, and the columns end on one line (`placesOf`). Which tile stands in which column is found by trying all the ways on the
   measured heights and keeping the one that leaves the least empty room under the columns, with what matters nearer the top left. */

/** The head and the chat in a layout, beside the ids of sections. */
export const PERSON = '@person'
export const CHAT = '@chat'

/** `wide`: two columns; `regular`: one; `compact`: half of a phone's screen. */
export type Size = 'wide' | 'regular' | 'compact'

/** A column is never narrower than this: below it there are fewer of them. */
const LEAST = 312
const MOST_UNIT = 400
/* A column this narrow is not split in two: half of it has no room for words. */
const PAIRED = 320
/* One column stands in the middle and does not stretch over a tablet. */
const SINGLE_UNIT = 560

export interface Grid {
  /** Columns the width has room for. */
  most: 1 | 2 | 3
  gap: number
  /** The width of one column. */
  unit: number
}

/** A portal with a thing or two beside the head does not spread over three columns. */
export function gridOf(width: number, things: number): Grid {
  const most = width >= LEAST * 3 + 32 && things > 2 ? 3 : width >= LEAST * 2 + 16 ? 2 : 1
  const gap = most === 1 ? 12 : 16
  const unit =
    most === 1 ? Math.min(width, SINGLE_UNIT) : Math.min(MOST_UNIT, Math.floor((width - gap * (most - 1)) / most))
  return { most, gap, unit }
}

export function widthOf(size: Size, { unit, gap }: Grid): number {
  if (size === 'wide') return unit * 2 + gap
  return size === 'compact' ? Math.floor((unit - gap) / 2) : unit
}

export interface Measured {
  id: string
  regular: number
  wide: number
  compact: number
  isRoomy: boolean
  /** Two columns are not too much for it. */
  isWide: boolean
}

export interface Sizes {
  person: { regular: number; wide: number }
  chat: number | undefined
  /** The hero that two columns are not too much for: it stands wide under the head. */
  hero: Measured | undefined
  /** The others, the most important first. */
  tiles: readonly Measured[]
  /** The first of them is the hero, though not a wide one: it stands right under the head. */
  isLed: boolean
  /** The second in the order asks for attention: in one column it stands above the chat too. */
  isSecondAsking?: boolean | undefined
  grid: Grid
}

export interface Layout {
  columns: 1 | 2 | 3
  /** The stack on top of the main column: the head, the chat or sections. */
  top: string[]
  topSize: Size
  /** Under it side by side; one column is a plain stack. */
  lower: string[][]
  lowerSize: Size
  /** The column beside the main one. */
  side: string[] | undefined
}

/* The chat fills this much below it with more of the conversation: a column it leads may be that much shorter for nothing. */
const CHAT_ROOM = 120
/* More tiles than this are not tried in every way: the rest go where it is lowest. */
const TRIED = 9

interface Found {
  /** How unevenly the columns end, 0 for a whole rectangle. */
  empty: number
  bins: string[][]
  /** The two first columns are one, and a lone tile in them is wide. */
  isSingle: boolean
}

interface Search {
  /** Where the first tile of each column would stand. */
  starts: readonly number[]
  gap: number
  heightOf: (tile: Measured) => number
  /** How much shorter the last column may be without a loss. */
  spare?: number
  /** The first two columns may be one wide column. */
  isPair?: boolean
  isLed?: boolean
}

function best(
  tiles: readonly Measured[],
  { starts, gap, heightOf, spare = 0, isPair = false, isLed = false }: Search,
): Found | undefined {
  const count = Math.min(tiles.length, TRIED)
  const columns = starts.length
  /* With tiles left over, a column that does not exist must not be offered to them. */
  const mayBeSingle = isPair && tiles.length <= TRIED
  const way = Array.from({ length: count }, () => 0)
  const tops = new Float64Array(count)
  const sums = new Float64Array(columns)
  let found: { cost: number; empty: number; way: number[]; isSingle: boolean } | undefined

  const lowest = (): number => {
    let at = 0
    for (let column = 1; column < columns; column += 1) if (sums[column]! < sums[at]!) at = column
    return at
  }
  const judge = (): void => {
    if (isLed && count > 0 && way[0] !== 0) return
    let isSingle = false
    if (mayBeSingle) {
      const inPair = way.reduce((all, column) => all + (column < 2 ? 1 : 0), 0)
      /* Under the wide part stand two columns, one wide tile or nothing: never a column with a hole beside it. */
      if (inPair === 1 ? way.includes(1) : inPair > 1 && !(way.includes(0) && way.includes(1))) return
      isSingle = inPair === 1
    }
    sums.set(starts)
    for (let at = 0; at < count; at += 1) {
      const column = way[at]!
      tops[at] = sums[column]!
      sums[column]! += (isSingle && column === 0 ? tiles[at]!.wide : heightOf(tiles[at]!)) + gap
    }
    if (isSingle) sums[1] = sums[0]!
    for (let at = count; at < tiles.length; at += 1) sums[lowest()]! += heightOf(tiles[at]!) + gap
    let height = 0
    for (const sum of sums) {
      if (sum - gap <= 0) return
      height = Math.max(height, sum - gap)
    }
    /* Squares: the room left under the columns is the same however the tiles stand, what differs is how evenly it is shared. */
    let squares = 0
    for (let column = 0; column < columns; column += 1) {
      const short = height - (sums[column]! - gap)
      squares += Math.max(0, short - (column === columns - 1 ? spare : 0)) ** 2
    }
    const empty = Math.sqrt(squares / columns) / height
    /* The earlier a tile in the order, the more its distance from the top left costs. */
    let cost = empty
    for (let at = 0; at < count; at += 1)
      cost += ((count - at) / count) * ((0.03 * tops[at]!) / height + (0.012 * way[at]!) / columns)
    if (isSingle && !tiles[way.indexOf(0)]?.isWide) cost += 0.15
    if (!found || cost < found.cost) found = { cost, empty, way: [...way], isSingle }
  }

  for (;;) {
    judge()
    let at = 0
    while (at < count && way[at] === columns - 1) way[at++] = 0
    if (at === count) break
    way[at]! += 1
  }
  if (!found) return undefined
  const { empty, isSingle } = found
  const bins: string[][] = starts.map(() => [])
  /* The heights count only for the tiles left over, and a wide column has none. */
  sums.set(starts)
  for (const [at, tile] of tiles.entries()) {
    const column = at < count ? found.way[at]! : lowest()
    bins[column]!.push(tile.id)
    sums[column]! += heightOf(tile) + gap
  }
  return { empty, bins, isSingle }
}

const oneColumn = (top: string[], lower: string[][] = [], lowerSize: Size = 'regular'): Layout => ({
  columns: 1,
  top,
  topSize: 'regular',
  lower,
  lowerSize,
  side: undefined,
})

export function pack({
  person,
  chat,
  hero,
  tiles,
  isLed,
  isSecondAsking = false,
  grid: { most, gap, unit },
}: Sizes): Layout {
  const lead = [PERSON, ...(hero ? [hero.id] : [])]
  if (most === 1) {
    /* One column: the head, the hero, the chat, then what needs the whole width; the rest stand two in a row. */
    const lone = hero ?? (isLed ? tiles[0] : undefined)
    const rest = tiles.filter((tile) => tile !== lone)
    const above = [...(lone ? [lone] : []), ...(isSecondAsking ? rest.slice(0, 1) : [])]
    const top = [PERSON, ...above.map(({ id }) => id), ...(chat === undefined ? [] : [CHAT])]
    const others = tiles.filter((tile) => !above.includes(tile))
    const narrow = unit < PAIRED ? [] : others.filter(({ isRoomy }) => !isRoomy)
    const halves = (of: readonly Measured[]) =>
      of.length > 1 ? best(of, { starts: [gap, gap], gap, heightOf: ({ compact }) => compact }) : undefined
    let small: readonly Measured[] = narrow
    let pair = halves(small)
    /* Two columns that end far apart: one tile takes the whole width, the one without which the rest ends evenly. */
    if (pair && pair.empty > 0.2 && narrow.length > 2) {
      for (const one of narrow) {
        const without = narrow.filter((tile) => tile !== one)
        const tried = halves(without)
        if (tried && tried.empty < pair.empty) [pair, small] = [tried, without]
      }
    }
    if (!pair) return oneColumn([...top, ...others.map(({ id }) => id)])
    const wide = others.filter((tile) => !small.includes(tile))
    return oneColumn([...top, ...wide.map(({ id }) => id)], pair.bins, 'compact')
  }

  /* As many columns as the width has room for, on every portal: the head and the chat are always found in the same places. */
  const under =
    (most === 3 ? person.wide : person.regular) + gap + (hero ? (most === 3 ? hero.wide : hero.regular) + gap : 0)
  const beside = chat === undefined ? 0 : chat + gap
  const one = best(tiles, {
    starts: most === 3 ? [under, under, beside] : [under, beside],
    gap,
    heightOf: ({ regular }) => regular,
    spare: chat === undefined ? 0 : CHAT_ROOM,
    isPair: most === 3,
    isLed,
  })
  /* Nothing for the column beside: the page is one column. */
  if (!one) return oneColumn([...lead, ...(chat === undefined ? [] : [CHAT]), ...tiles.map(({ id }) => id)])
  const side = [...(chat === undefined ? [] : [CHAT]), ...one.bins.at(-1)!]
  if (most === 2) return { ...oneColumn([...lead, ...one.bins[0]!]), columns: 2, side }
  const lower = one.isSingle ? [one.bins[0]!] : one.bins.slice(0, 2).filter(({ length }) => length > 0)
  return { columns: 3, top: lead, topSize: 'wide', lower, lowerSize: one.isSingle ? 'wide' : 'regular', side }
}

export interface Place {
  left: number
  top: number
  width: number
  height: number
}

export interface Placing {
  places: ReadonlyMap<string, Place>
  width: number
  height: number
}

/* Tiles side by side that differ less than this look like a mistake: they take one height. */
const NEAR = 28
/* More room than this at the end of a tile is a hole in it: its column ends where its content does. */
const STRETCH = 120

type HeightOf = (id: string) => number

interface Column {
  ids: readonly string[]
  left: number
  from: number
  width: number
}

const endOf = ({ ids, from }: Pick<Column, 'ids' | 'from'>, gap: number, heightOf: HeightOf): number =>
  ids.reduce((top, id) => top + heightOf(id) + gap, from) - gap

/** The columns that stand side by side and end on one line, and what stands above them. */
function columnsOf(layout: Layout, grid: Grid, heightOf: HeightOf): { above: Column | undefined; beside: Column[] } {
  const { unit, gap } = grid
  const main = layout.columns === 3 ? widthOf('wide', grid) : unit
  const top: Column = { ids: layout.top, left: 0, from: 0, width: widthOf(layout.topSize, grid) }
  const under = endOf(top, gap, heightOf) + gap
  const width =
    layout.lower.length > 1
      ? Math.floor((main - gap * (layout.lower.length - 1)) / layout.lower.length)
      : widthOf(layout.lowerSize, grid)
  const lower = layout.lower.map((ids, at) => ({ ids, left: at * (width + gap), from: under, width }))
  const side = layout.side && { ids: layout.side, left: main + gap, from: 0, width: unit }
  /* A plain stack on top is a column of its own when nothing stands under it. */
  return lower.length > 0
    ? { above: top, beside: [...lower, ...(side ? [side] : [])] }
    : { above: undefined, beside: [top, ...(side ? [side] : [])] }
}

/** What is higher than its content from the start and stays so while the person works, or what stands under it would move: tiles of one
    row that nearly agree, and the chat, which has more to say when there is room. */
export function floorsOf(layout: Layout, grid: Grid, heightOf: HeightOf): Map<string, number> {
  const { gap } = grid
  const floors = new Map<string, number>()
  const floored: HeightOf = (id) => Math.max(heightOf(id), floors.get(id) ?? 0)
  if (layout.lower.length > 1) {
    for (let row = 0; ; row += 1) {
      const ids = layout.lower.map((column) => column[row])
      const isLast = layout.lower.map((column) => row === column.length - 1)
      /* A row ends all the columns or none: the last tile of a shorter one goes on to the line. */
      if (!ids.every((id) => id !== undefined) || new Set(isLast).size > 1) break
      const heights = ids.map(heightOf)
      const most = Math.max(...heights)
      if (most - Math.min(...heights) > NEAR) break
      for (const id of ids) floors.set(id, most)
    }
  }
  if (layout.side?.includes(CHAT)) {
    const { beside } = columnsOf(layout, grid, floored)
    const line = Math.max(...beside.map((column) => endOf(column, gap, floored)))
    const own = endOf(beside.at(-1)!, gap, floored)
    floors.set(CHAT, heightOf(CHAT) + line - own)
  }
  return floors
}

/** Where everything of a layout stands, by the heights the things have now. Columns side by side end on one line: the last tile of each
    goes down to it, so that nothing above moves when a height changes. */
export function placesOf(
  layout: Layout,
  grid: Grid,
  heightOf: HeightOf,
  floors?: ReadonlyMap<string, number>,
): Placing {
  const { gap } = grid
  const floored: HeightOf = (id) => Math.max(heightOf(id), floors?.get(id) ?? 0)
  const { above, beside } = columnsOf(layout, grid, floored)
  const line = Math.max(...beside.map((column) => endOf(column, gap, floored)))
  const places = new Map<string, Place>()
  const stack = (column: Column, room: number): void => {
    let top = column.from
    for (const [at, id] of column.ids.entries()) {
      const height = floored(id) + (at === column.ids.length - 1 ? room : 0)
      places.set(id, { left: column.left, top, width: column.width, height })
      top += height + gap
    }
  }
  if (above) stack(above, 0)
  for (const column of beside) {
    const last = column.ids.at(-1)
    const room = line - endOf(column, gap, floored)
    /* The head is words on the page, it has no edge to be level. */
    const isElastic = last !== PERSON && (last === CHAT || room <= STRETCH)
    stack(column, isElastic ? room : 0)
  }
  const width = Math.max(...[...places.values()].map((place) => place.left + place.width))
  return { places, width, height: Math.max(0, line) }
}
