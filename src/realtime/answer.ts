/* A READ THAT NAMES THE STATE IT HAS is answered with what has changed since: nothing, a difference, or the whole. Only the name is trusted
   to the tab, and it opens nothing: the answer is always made for the person who asks, and only then set against the state. */

import type { H3Event } from 'nitro/h3'

import { differenceOf, lengthOf, type Print, printOf, type State, stateOf, textOf } from './difference.ts'
import { NO_STATE, STATE_HEADER } from './protocol.ts'

/* An answer longer than this is sent as it is: to take it apart would hold the pod. */
const LENGTH_MAX = 1_000_000
/* A shorter one is sent whole or not at all, and is not worth remembering. */
const LENGTH_MIN = 300

const STATES_MAX = 5_000
const ROWS_MAX = 1_000_000
const KEPT_MS = 60 * 60_000

declare module 'h3' {
  interface H3EventContext {
    /** What a read with a state was answered with, for the metrics (`runtime/turns.ts`): this file is in portals without them too. Lengths are
     *  of the JSON, before compression. */
    realtimeAnswer?: {
      /** `forgotten`: the whole, because the state is not known to this pod. */
      how: 'same' | 'difference' | 'whole' | 'forgotten'
      length: number
      sent: number
      /** The tab has had another answer before. */
      isChanged: boolean
    }
  }
}

const prints = new Map<string, { print: Print; rows: number; at: number }>()
let rowsKept = 0

function forget(name: string): void {
  const kept = prints.get(name)
  if (!kept) return
  prints.delete(name)
  rowsKept -= kept.rows
}

/** The oldest go first; one that is asked for again is the youngest. */
function remember(state: State): void {
  const now = performance.now()
  const print = prints.get(state.name)?.print ?? printOf(state)
  forget(state.name)
  const rows = Array.from(print.pieces.values(), (piece) => piece.rows?.length ?? 0).reduce((sum, n) => sum + n, 0)
  prints.set(state.name, { print, rows, at: now })
  rowsKept += rows
  for (const [name, { at }] of prints) {
    if (prints.size <= STATES_MAX && rowsKept <= ROWS_MAX && now - at < KEPT_MS) break
    forget(name)
  }
}

/** What the handler returns for an answer whose state is known. Without a state in the request: the whole. */
export function answerFrom({ req, res, context }: H3Event, state: State): string | null {
  const { headers } = res
  const named = req.headers.get(STATE_HEADER)
  const length = lengthOf(state)
  if (named !== null && length <= LENGTH_MAX) {
    const former = prints.get(named)?.print
    const difference = named === state.name || !former ? undefined : differenceOf(former, state)
    if (length >= LENGTH_MIN) remember(state)
    const way = named === state.name ? 'same' : difference === undefined ? 'whole' : 'difference'
    headers.set(STATE_HEADER, `${way} ${state.name}`)
    const isForgotten = way === 'whole' && !former && named !== NO_STATE
    context.realtimeAnswer = {
      how: isForgotten ? 'forgotten' : way,
      length,
      sent: way === 'same' ? 0 : (difference?.length ?? length),
      isChanged: way !== 'same' && named !== NO_STATE,
    }
    /* Kept by the browser, it would be taken for the answer by the next one who asks for this address. */
    if (way !== 'whole') headers.set('cache-control', 'no-store')
    if (way === 'same') {
      res.status = 204
      return null
    }
    headers.set('content-type', 'application/json;charset=UTF-8')
    return difference ?? textOf(state)
  }
  headers.set('content-type', 'application/json;charset=UTF-8')
  return textOf(state)
}

/* The endpoint speaks of its answer itself, or the answer is no JSON of ours. */
const OWN_HEADERS = ['etag', 'content-type', 'content-encoding', 'content-disposition', 'last-modified']

/** For the wrappers of `/access`, the answer to a `GET`: whatever is not a plain JSON answer to a read with a state passes as it is. */
export function answerByState<Result>(event: H3Event, result: Result): Result {
  const { req, res } = event
  if (!req.headers.has(STATE_HEADER)) return result
  if ((res.status ?? 200) !== 200 || OWN_HEADERS.some((name) => res.headers.has(name))) return result
  const state = stateOf(result)
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the tab turns it back into the `Result` it is typed by */
  return state === undefined ? result : (answerFrom(event, state) as Result)
}
