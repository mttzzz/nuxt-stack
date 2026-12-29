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

/** Rows of a table that come through these circles: `watch` tells one of them of every row the answer is made of. */
export interface LiveThrough {
  readonly table: string
  readonly of: OwnCircle | readonly OwnCircle[]
}

export type LivePart = string | readonly [table: string, id: string] | LiveThrough

/* What a query is made of: tables by their names in `defineRealtime({ tables })`, one row of a table by its id, or a table through whose
   circle its rows come. A sentence instead says why the query is not live. */
export type Live = string | readonly LivePart[]
