import type { Circle, Position } from './protocol.ts'

/* A portal lists its topics once, as a type both sides import:

   interface Topics {
     shifts: Changed<{ groupId: string; days: string[] }>
     notice: Told<{ id: string; title: string }>
   } */

declare const kind: unique symbol

/** Something has changed: the tab reads it again if it is on the screen. */
export type Changed<Data extends object = object> = Data & { readonly [kind]?: 'changed' }
/** The data themselves, no request follows. For what is written once and never changes: a notice, a line of a chat. Not a count: two
 *  messages may arrive either way, so a number is a query. */
export type Told<Data extends object> = Data & { readonly [kind]?: 'told' }

/** Positions of the person's channels, taken before the data were read; they come to the tab with the first read. */
export type RealtimePositions = Partial<Record<Circle, Position>>

/** Circles the tab hears of its own accord: an open record is named by its row. */
type OwnCircle = Exclude<Circle, 'all' | `item/${string}`>

interface Narrowed {
  readonly table: string
  /** Rows that come through these circles: `watch` tells one of them of every row the answer is made of. */
  readonly of?: OwnCircle | readonly OwnCircle[] | undefined
  /** Rows of these calendar days, `2026-12-01`, the last one included: every row the answer is made of is of one of them. `watch` of the table
   *  says which columns they are in. */
  readonly days?: readonly [first: string, last: string] | undefined
}

/** A part of the rows of a table. */
export type NarrowTable = Narrowed & (Pick<Required<Narrowed>, 'of'> | Pick<Required<Narrowed>, 'days'>)

export type LivePart = string | readonly [table: string, id: string] | NarrowTable

/* What a query is made of: tables by their names in `defineRealtime({ tables })`, one row of a table by its id, or a part of a
   table: through whose circle its rows come, of which days they are. A sentence instead says why the query is not live. */
export type Live = string | readonly LivePart[]
