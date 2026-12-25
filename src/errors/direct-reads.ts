/* READS THAT BYPASS VUE-QUERY (selects, table rows, the project's own store): a failure the page is silent about is reported by the
   same `/query/notice` strip. */

import { getCurrentScope, onScopeDispose, shallowReactive } from 'vue'

export interface DirectRead {
  /** The read error while it is on screen. Keep it until an answer, not until a new attempt: otherwise the strip flickers. */
  error: () => unknown
  hasData: () => boolean
  /** There is data on screen, but it is old: when it arrived. `undefined`: there is none, or part is missing. */
  staleSince?: () => number | undefined
  /** The read that is under way: since when an answer has been awaited, its own retries included, and what the last attempt failed with. With it the
   *  strip does not wait for the read to give up. */
  asking?: () => Asking | undefined
  /** Read again: on «Повторить» and on its own, every half a minute or less often.
   *  `isAsked` — a person asks or the network is back: cut the attempt that hangs. */
  retry: (isAsked: boolean) => Promise<void>
}

export interface Asking {
  since: number
  error?: unknown
}

export const directReads: Set<DirectRead> = shallowReactive(new Set())

/** Hands the read to the strip. Lasts until the scope ends: when the component is gone, its failure is gone too. */
export function watchDirectRead(read: DirectRead): void {
  if (import.meta.server || getCurrentScope() === undefined) return
  directReads.add(read)
  onScopeDispose(() => directReads.delete(read))
}
