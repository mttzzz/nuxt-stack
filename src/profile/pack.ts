/* THE COMPOSITION. The main column holds the head and the hero, wide, and splits in two under them; the column beside it starts with the
   chat. A thing has two heights: `natural`, that of its content, and `more`, how much higher it can be and still be full, because it has
   more to say. Columns side by side always end on one line; the room this gives goes to the things that can fill it, and what nobody fills
   is a hole. Which tile stands in which column is found by trying all the ways and keeping the one with the least holes, with what matters
   nearer the top left. */

/** The head and the chat in a layout, beside the ids of sections. */
export const PERSON = '@person'
export const CHAT = '@chat'

/** The heights of tiles side by side stand on the grid of one line of small text: a step between two of them is never so small that it looks like a slip,
    and a tile says more in the same lines. */
export const LINE = 24
export const onGrid = (height: number): number => Math.ceil(height / LINE) * LINE

/** The head is words on the page: a little more air under them is not seen as empty. */
const AIR = LINE * 2

/** `wide`: two columns; `regular`: one; `compact`: half of a phone's screen. */
export type Size = 'wide' | 'regular' | 'compact'

/** A column is never narrower than this: below it there are fewer of them. */
const LEAST = 312
const MOST_UNIT = 400
/* A column this narrow is not split in two: half of it has no room for words. */
const PAIRED = 320
/* One column stands in the middle and does not stretch over a tablet. */
const SINGLE_UNIT = 560

export type Columns = 1 | 2 | 3

export interface Grid {
  most: Columns
  gap: number
  /** The width of one column. */
  unit: number
}

/** The columns a width has room for. A portal with a thing or two beside the head does not spread over three. */
export const columnsIn = (width: number, things: number): Columns =>
  width >= LEAST * 3 + 32 && things > 2 ? 3 : width >= LEAST * 2 + 16 ? 2 : 1

export function gridOf(width: number, most: Columns): Grid {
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
  /** How much higher than its content it can be and still be full. */
  more: number
  /** What the grid of a line has added to its content already: at the end of a column it is seen as empty too. */
  loose?: number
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
  /** The largest hole at the end of a column, px. */
  hole: number
}

/* More tiles than this are not tried in every way: the rest go where it is lowest. */
const TRIED = 9

interface Found {
  /** Of the highest column. */
  height: number
  /** The largest hole at the end of a column, px. */
  hole: number
  bins: string[][]
  /** The two first columns are one, and a lone tile in them is wide. */
  isSingle: boolean
}

interface Search {
  /** Where the first tile of each column would stand. */
  starts: readonly number[]
  gap: number
  heightOf: (tile: Measured) => number
  /** The first so many columns stand under the head. */
  headed?: number
  /** What the things already standing in each column can fill. */
  fills?: readonly number[]
  /** The first two columns may be one wide column. */
  isPair?: boolean
  isLed?: boolean
}

/** The air under the head: as much as the largest need of a column under it that nothing there can fill, and as all of them have room for. */
const airOf = (rooms: readonly number[], fills: ArrayLike<number>): number =>
  Math.min(AIR, Math.max(0, ...rooms.map((room, column) => room - fills[column]!)), ...rooms)

function best(
  tiles: readonly Measured[],
  { starts, gap, heightOf, headed = 0, fills, isPair = false, isLed = false }: Search,
): Found | undefined {
  const count = Math.min(tiles.length, TRIED)
  const columns = starts.length
  /* With tiles left over, a column that does not exist must not be offered to them. */
  const mayBeSingle = isPair && tiles.length <= TRIED
  const way = Array.from({ length: count }, () => 0)
  const tops = new Float64Array(count)
  const sums = new Float64Array(columns)
  /* What the things of each column can fill, and what is loose already in the last of them. */
  const filled = new Float64Array(columns)
  const loose = new Float64Array(columns)
  let found: { cost: number; height: number; hole: number; way: number[]; isSingle: boolean } | undefined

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
    if (fills) filled.set(fills)
    else filled.fill(0)
    loose.fill(0)
    for (let at = 0; at < count; at += 1) {
      const column = way[at]!
      filled[column]! += tiles[at]!.more
      loose[column] = tiles[at]!.loose ?? 0
      tops[at] = sums[column]!
      sums[column]! += (isSingle && column === 0 ? tiles[at]!.wide : heightOf(tiles[at]!)) + gap
    }
    if (isSingle) [sums[1], filled[1]] = [sums[0]!, filled[0]!]
    for (let at = count; at < tiles.length; at += 1) sums[lowest()]! += heightOf(tiles[at]!) + gap
    let height = 0
    for (const sum of sums) {
      if (sum - gap <= 0) return
      height = Math.max(height, sum - gap)
    }
    /* Squares: the room left under the columns is the same however the tiles stand, what differs is how evenly it is shared. */
    let squares = 0
    let most = 0
    let air = 0
    if (headed > 0) {
      const rooms = Array.from({ length: headed }, (_, column) => height - (sums[column]! - gap))
      air = airOf(rooms, filled)
    }
    for (let column = 0; column < columns; column += 1) {
      const short = height - (sums[column]! - gap) - (column < headed ? air : 0)
      /* Less than a line is no hole. Of two ways without one, the evener. */
      const hole = Math.max(0, short + loose[column]! - filled[column]! - LINE)
      squares += hole ** 2 + (short / 8) ** 2
      most = Math.max(most, hole)
    }
    const empty = Math.sqrt(squares / columns) / height
    /* The earlier a tile in the order, the more its distance from the top left costs. */
    let cost = empty
    for (let at = 0; at < count; at += 1)
      cost += ((count - at) / count) * ((0.03 * tops[at]!) / height + (0.012 * way[at]!) / columns)
    if (isSingle && !tiles[way.indexOf(0)]?.isWide) cost += 0.15
    if (!found || cost < found.cost) found = { cost, height, hole: most, way: [...way], isSingle }
  }

  for (;;) {
    judge()
    let at = 0
    while (at < count && way[at] === columns - 1) way[at++] = 0
    if (at === count) break
    way[at]! += 1
  }
  if (!found) return undefined
  const { height, hole, isSingle } = found
  const bins: string[][] = starts.map(() => [])
  /* The heights count only for the tiles left over, and a wide column has none. */
  sums.set(starts)
  for (const [at, tile] of tiles.entries()) {
    const column = at < count ? found.way[at]! : lowest()
    bins[column]!.push(tile.id)
    sums[column]! += heightOf(tile) + gap
  }
  return { height, hole, bins, isSingle }
}

/** Nothing, each one, each two of them. */
function* pairsOf<T>(of: readonly T[]): Generator<readonly T[]> {
  yield []
  for (const [at, one] of of.entries()) {
    yield [one]
    for (const other of of.slice(at + 1)) yield [one, other]
  }
}

const oneColumn = (top: string[], lower: string[][] = [], lowerSize: Size = 'regular', hole = 0): Layout => ({
  columns: 1,
  top,
  topSize: 'regular',
  lower,
  lowerSize,
  side: undefined,
  hole,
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
    const lengthOf = (of: readonly Measured[]): number => of.reduce((sum, { regular }) => sum + regular + gap, 0)
    /* A pair is there to make the page shorter. It costs its length and twice its hole, the tiles left out of it their own length; against
       it stands the plain stack. */
    let pair: { found: Found; small: readonly Measured[] } | undefined
    let shortest = lengthOf(narrow)
    for (const out of pairsOf(narrow)) {
      const small = narrow.filter((tile) => !out.includes(tile))
      if (small.length < 2) continue
      const found = best(small, { starts: [gap, gap], gap, heightOf: ({ compact }) => compact })
      if (!found) continue
      /* Up to a line it is no hole; past that all of it is seen, the first line too. */
      const empty = found.hole > 0 ? found.hole + LINE : 0
      const length = found.height + empty * 2 + lengthOf(out)
      if (length < shortest) [pair, shortest] = [{ found, small }, length]
    }
    if (!pair) return oneColumn([...top, ...others.map(({ id }) => id)])
    const { small, found } = pair
    const wide = others.filter((tile) => !small.includes(tile))
    return oneColumn([...top, ...wide.map(({ id }) => id)], found.bins, 'compact', found.hole)
  }

  /* The head and the chat are always found in the same places: the head at the top left, the chat at the top right. */
  const under =
    (most === 3 ? person.wide : person.regular) + gap + (hero ? (most === 3 ? hero.wide : hero.regular) + gap : 0)
  const beside = chat === undefined ? 0 : chat + gap
  const one = best(tiles, {
    starts: most === 3 ? [under, under, beside] : [under, beside],
    gap,
    heightOf: ({ regular }) => regular,
    fills: most === 3 ? [0, 0, chat ?? 0] : [0, chat ?? 0],
    headed: most - 1,
    isPair: most === 3,
    isLed,
  })
  /* Nothing for the column beside: the page is one column. */
  if (!one) return oneColumn([...lead, ...(chat === undefined ? [] : [CHAT]), ...tiles.map(({ id }) => id)])
  const side = [...(chat === undefined ? [] : [CHAT]), ...one.bins.at(-1)!]
  if (most === 2) return { ...oneColumn([...lead, ...one.bins[0]!]), columns: 2, side, hole: one.hole }
  const lower = one.isSingle ? [one.bins[0]!] : one.bins.slice(0, 2).filter(({ length }) => length > 0)
  return {
    columns: 3,
    top: lead,
    topSize: 'wide',
    lower,
    lowerSize: one.isSingle ? 'wide' : 'regular',
    side,
    hole: one.hole,
  }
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

/** Where columns side by side end: at the lowest edge. The head is words on the page and has none. */
const lineOf = (beside: readonly Column[], gap: number, heightOf: HeightOf): number =>
  Math.max(0, ...beside.filter(({ ids }) => ids.at(-1) !== PERSON).map((column) => endOf(column, gap, heightOf)))

/** The heights given to what other things stand under. The room of a column is shared among all that can fill it, the chat first, then from
    the last one up; the last thing of a column goes to the line whatever happens above, so it is not named here.
    `kept`: a height has changed since. The air under the head stays, or everything would move; and so does the column of the thing under the
    hand of the person, `id`, or it would go from under the pointer. */
export function heldOf(
  layout: Layout,
  grid: Grid,
  heightOf: HeightOf,
  moreOf: HeightOf,
  kept?: { held: ReadonlyMap<string, number>; id?: string | undefined },
): Map<string, number> {
  const { gap } = grid
  const held = new Map<string, number>()
  const height: HeightOf = (id) => Math.max(heightOf(id), held.get(id) ?? 0)
  if (kept) {
    const { id: hand } = kept
    const own =
      hand === undefined
        ? []
        : [layout.top, ...layout.lower, layout.side ?? []].filter((ids) => ids.includes(hand)).flat()
    for (const id of [PERSON, ...own]) if (kept.held.has(id)) held.set(id, kept.held.get(id)!)
  }
  const { beside } = columnsOf(layout, grid, height)
  const line = lineOf(beside, gap, height)
  const roomIn = (column: Column): number => line - endOf(column, gap, height)
  /* The head has air to give where columns stand under it, not in a stack of its own. */
  const headed = layout.columns > 1 ? beside.filter(({ ids }) => ids !== layout.side) : []
  const isAiry = !kept && headed.length > 0 && headed.every(({ ids }) => ids.at(-1) !== PERSON)
  const air = isAiry
    ? airOf(
        headed.map(roomIn),
        headed.map(({ ids }) => ids.reduce((sum, id) => sum + (id === PERSON ? 0 : moreOf(id)), 0)),
      )
    : 0
  if (air > 0) held.set(PERSON, heightOf(PERSON) + air)
  for (const column of beside) {
    if (kept?.id !== undefined && column.ids.includes(kept.id)) continue
    let room = line - endOf(column, gap, height) - (headed.includes(column) && !column.ids.includes(PERSON) ? air : 0)
    for (const id of column.ids.toReversed().toSorted((one, other) => Number(other === CHAT) - Number(one === CHAT))) {
      if (id === PERSON) continue
      const most = Math.min(room, moreOf(id))
      const own = id === CHAT ? most : Math.floor(most / LINE) * LINE
      if (own <= 0) continue
      room -= own
      if (id !== column.ids.at(-1)) held.set(id, heightOf(id) + own)
    }
  }
  return held
}

/** Where everything of a layout stands, by the heights the things have now. */
export function placesOf(layout: Layout, grid: Grid, heightOf: HeightOf, held?: ReadonlyMap<string, number>): Placing {
  const { gap } = grid
  const height: HeightOf = (id) => Math.max(heightOf(id), held?.get(id) ?? 0)
  const { above, beside } = columnsOf(layout, grid, height)
  const line = lineOf(beside, gap, height)
  const places = new Map<string, Place>()
  let bottom = line
  for (const column of above ? [above, ...beside] : beside) {
    let top = column.from
    for (const [at, id] of column.ids.entries()) {
      const isLast = at === column.ids.length - 1 && column !== above && id !== PERSON
      const own = isLast ? line - top : height(id)
      places.set(id, { left: column.left, top, width: column.width, height: own })
      top += own + gap
    }
    bottom = Math.max(bottom, top - gap)
  }
  const width = Math.max(...[...places.values()].map((place) => place.left + place.width))
  return { places, width, height: bottom }
}

/** The columns are found as everything else: three where the width has them, two when three leave a hole that two do not. A column fewer
    makes the page longer: it is worth a line. */
export function choose(room: Columns, layoutIn: (most: Columns) => Layout): { layout: Layout; most: Columns } {
  const layout = layoutIn(room)
  if (room < 3 || layout.hole === 0) return { layout, most: room }
  const narrower = layoutIn(2)
  return narrower.hole + LINE < layout.hole ? { layout: narrower, most: 2 } : { layout, most: room }
}
