/* LISTS THAT WANT TO BE LIVE put themselves here (`./offer-list.ts`), and `/realtime/client` follows them. A list knows nothing of messages, and
   the package's tables bring none of `/realtime` along. */

import { shallowReactive } from 'vue'

import type { Live } from '../realtime/types.ts'

/** What a list could not be read with. `hasRows`: there are rows on the screen, old ones. */
export interface ListFailure {
  error: unknown
  hasRows: boolean
}

export interface LiveList {
  url: () => string
  live: () => Live | undefined
  every: number | undefined
  /**
   * Ends with the reading of the rows that is under way, or reads the loaded ones anew: after the quiet window of the person's own edit,
   * which a message is never dropped for. Answers with what it has failed with.
   */
  read: () => Promise<ListFailure | undefined>
  /** Ends with the reading of the rows that is under way; `undefined`: there is none. */
  underWay: () => Promise<void> | undefined
  /** Has it been read, be it once? `undefined`: nobody has asked for it yet. */
  isAnswered: () => boolean | undefined
  /** Of the last reading. */
  failure: () => ListFailure | undefined
}

/** `false`: kept alive out of sight. */
export const liveLists: Map<LiveList, boolean> = shallowReactive(new Map())

/** Called each time a request for the rows of a list leaves, right before it: `isAsked`, the person waits for this one. A next page by scrolling
 *  does not count. */
export const sends: { tell?: ((list: LiveList, isAsked: boolean) => void) | undefined } = {}
