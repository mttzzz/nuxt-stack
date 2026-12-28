/* THE STATE OF AN ANSWER, AND WHAT IS BETWEEN TWO OF THEM. Pure: the server and the tab import it.

   An answer is taken apart into the texts of its pieces: every field of the object is one, and in a field that is a list of objects every
   row is. A piece is known by the hash of its text and a state by the hash of those, so a difference names what the tab holds already by its
   place there and brings the rest. Rows need no `id`: one that has changed is another one, and an order is an order of places.

   The tab works on texts too: what it puts together is the text the server would have sent, or it is refused, because the name of the state
   does not come out. */

interface Rows {
  texts: readonly string[]
  hashes: ArrayLike<number>
}
type Piece = { hash: number; text: string } | { hash: number; rows: Rows }

export interface State {
  /** The same for equal answers, in the server and in the tab. */
  name: string
  /** By the name of the field; an answer that is not taken apart by fields has the only piece under ''. */
  pieces: ReadonlyMap<string, Piece>
  isObject: boolean
}

/** What is enough to tell a difference from a state: hashes, nothing of the content but the names of the fields. */
export interface Print {
  name: string
  isObject: boolean
  pieces: ReadonlyMap<string, { hash: number; rows?: Float64Array }>
}

/** JSON as it travels. */
export interface Difference {
  from: string
  to: string
  /** The fields in their order, when it is another one. */
  keys?: readonly string[]
  changed: readonly (readonly [key: string, change: Change])[]
}
type Change =
  | { value: unknown }
  /** Pairs: from which place of the former list and how many; `-1`: so many of the new ones. */
  | { places: readonly number[]; rows: readonly unknown[] }

/* An object with more is a dictionary: a piece for each word would cost more than it saves. */
const FIELDS_MAX = 100
/* A difference that is nearly as long as the answer is only more work. */
const WORTH = 0.8

/** 53 bits (cyrb53): enough for a chance no portal meets, and the same in Bun and in every browser without waiting. */
function hash(text: string): number {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return 4294967296 * (2097151 & b) + (a >>> 0)
}

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !('toJSON' in value && typeof value.toJSON === 'function')

/** What `JSON.stringify` writes by its fields, and nothing else: no class, no stream, no file. */
function isPlain(value: unknown): value is Record<string, unknown> | unknown[] {
  if (!isObject(value)) return false
  if (Array.isArray(value)) return true
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/* The opening bracket alone is no JSON: a list of rows cannot be taken for a text. */
const pieceOfRows = (texts: readonly string[], hashes: number[]): Piece => ({
  hash: hash(`[${hashes.join()}`),
  rows: { texts, hashes },
})
const pieceOfText = (text: string): Piece => ({ hash: hash(text), text })

/** `undefined`: JSON leaves such a field out. `findIndex` sees the holes of a list, `every` does not. */
function pieceOf(value: unknown): Piece | undefined {
  if (Array.isArray(value) && value.length > 0 && value.findIndex((row) => !isObject(row)) === -1) {
    const texts = value.map((row) => JSON.stringify(row))
    return pieceOfRows(texts, texts.map(hash))
  }
  const text: string | undefined = JSON.stringify(value)
  return text === undefined ? undefined : pieceOfText(text)
}

function named(pieces: ReadonlyMap<string, Piece>, isByFields: boolean): State {
  const all = Array.from(pieces, ([key, piece]) => [key, piece.hash])
  return { name: hash(JSON.stringify([isByFields, all])).toString(36), pieces, isObject: isByFields }
}

/** `undefined`: the answer is no plain JSON, a file or a stream, and is to be sent as it is. */
export function stateOf(answer: unknown): State | undefined {
  if (!isPlain(answer)) return undefined
  const keys = Array.isArray(answer) ? [] : Object.keys(answer)
  if (Array.isArray(answer) || keys.length > FIELDS_MAX) return named(new Map([['', pieceOf(answer)!]]), false)
  const pieces = new Map<string, Piece>()
  for (const key of keys) {
    const piece = pieceOf(answer[key])
    if (piece) pieces.set(key, piece)
  }
  return named(pieces, true)
}

/** The state of `{ ...shared, ...own }`, without a look into the content of either. */
export function merged(shared: State, own: State): State {
  if (!shared.isObject || !own.isObject) throw new TypeError('only answers that are objects can be merged')
  /* The order of the fields as an object has it: whole numbers come first. */
  return named(
    new Map(Object.entries({ ...Object.fromEntries(shared.pieces), ...Object.fromEntries(own.pieces) })),
    true,
  )
}

const textOfPiece = (piece: Piece): string => ('text' in piece ? piece.text : `[${piece.rows.texts.join()}]`)

/** The whole answer, as `JSON.stringify` writes it. */
export function textOf({ pieces, isObject: isByFields }: State): string {
  if (!isByFields) return textOfPiece(pieces.get('')!)
  return `{${Array.from(pieces, ([key, piece]) => `${JSON.stringify(key)}:${textOfPiece(piece)}`).join()}}`
}

export const printOf = ({ name, pieces, isObject: isByFields }: State): Print => ({
  name,
  isObject: isByFields,
  pieces: new Map(
    Array.from(pieces, ([key, piece]) => [
      key,
      { hash: piece.hash, ...('rows' in piece && { rows: Float64Array.from(piece.rows.hashes) }) },
    ]),
  ),
})

function changeOfRows(former: ArrayLike<number>, { texts, hashes }: Rows): string {
  /* One changed row of many: what stands before it and after it is found without a map. */
  const least = Math.min(former.length, hashes.length)
  let head = 0
  while (head < least && former[head] === hashes[head]) head += 1
  let tail = 0
  while (tail < least - head && former[former.length - 1 - tail] === hashes[hashes.length - 1 - tail]) tail += 1

  const known = new Map<number, number>()
  for (let place = former.length - tail - 1; place >= head; place -= 1) known.set(former[place]!, place)

  const places: number[] = []
  const rows: string[] = []
  function add(place: number, count: number): void {
    if (count === 0) return
    const [from = -1, length = 0] = places.slice(-2)
    /* Of nothing, or of rows of another kind: a new run. */
    if (length > 0 && (from === -1 ? place === -1 : place === from + length)) places[places.length - 1] = length + count
    else places.push(place, count)
  }
  add(0, head)
  for (let i = head; i < hashes.length - tail; i += 1) {
    const place = known.get(hashes[i]!) ?? -1
    if (place === -1) rows.push(texts[i]!)
    add(place, 1)
  }
  add(former.length - tail, tail)
  return `{"places":[${places.join()}],"rows":[${rows.join()}]}`
}

/** The text of a `Difference`; `undefined` where the whole answer is the better one to send. */
export function differenceOf(former: Print, next: State): string | undefined {
  if (former.isObject !== next.isObject) return undefined
  const changed: string[] = []
  for (const [key, piece] of next.pieces) {
    const before = former.pieces.get(key)
    if (before?.hash === piece.hash) continue
    const change = 'rows' in piece ? changeOfRows(before?.rows ?? [], piece.rows) : `{"value":${piece.text}}`
    changed.push(`[${JSON.stringify(key)},${change}]`)
  }
  const keys = [...next.pieces.keys()]
  const formerKeys = [...former.pieces.keys()]
  const isSameOrder = keys.length === formerKeys.length && keys.every((key, i) => key === formerKeys[i])
  const order = isSameOrder ? '' : `"keys":${JSON.stringify(keys)},`
  const text = `{"from":"${former.name}","to":"${next.name}",${order}"changed":[${changed.join()}]}`
  return text.length < WORTH * lengthOf(next) ? text : undefined
}

/** Of the whole answer, near enough: without the names of the fields. */
export function lengthOf({ pieces }: State): number {
  let length = 0
  for (const piece of pieces.values()) {
    if ('text' in piece) length += piece.text.length
    else for (const text of piece.rows.texts) length += text.length + 1
  }
  return length
}

function rowsAfter(former: Piece | undefined, { places, rows }: Extract<Change, { rows: unknown }>): Piece {
  const held: Rows = former !== undefined && 'rows' in former ? former.rows : { texts: [], hashes: [] }
  const texts: string[] = []
  const hashes: number[] = []
  let taken = 0
  for (let at = 0; at < places.length; at += 2) {
    const from = places[at]!
    for (let i = 0; i < places[at + 1]!; i += 1) {
      const text = from === -1 ? JSON.stringify(rows[taken + i]) : held.texts[from + i]
      if (text === undefined) throw new RangeError('no such row')
      texts.push(text)
      hashes.push(from === -1 ? hash(text) : held.hashes[from + i]!)
    }
    if (from === -1) taken += places[at + 1]!
  }
  return pieceOfRows(texts, hashes)
}

/** The next state; `undefined`: refused, the difference is of another state or does not lead to the one it names. */
export function applied(former: State, difference: Difference): State | undefined {
  if (difference.from !== former.name) return undefined
  try {
    const changed = new Map(
      difference.changed.map(([key, change]) => [
        key,
        'rows' in change ? rowsAfter(former.pieces.get(key), change) : pieceOfText(JSON.stringify(change.value)),
      ]),
    )
    const keys = difference.keys ?? [...former.pieces.keys()]
    const pieces = new Map(keys.map((key) => [key, changed.get(key) ?? former.pieces.get(key)!]))
    const next = named(pieces, former.isObject)
    return next.name === difference.to ? next : undefined
  } catch {
    /* Not a difference at all, or one that leads nowhere: the whole answer is asked for. */
    return undefined
  }
}
