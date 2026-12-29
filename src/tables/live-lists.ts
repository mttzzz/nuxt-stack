/* LISTS THAT WANT TO BE LIVE put themselves here, and `/realtime/client` follows them. A list knows nothing of messages, and the package's
   tables bring none of `/realtime` along. */

import { getCurrentInstance, getCurrentScope, onActivated, onDeactivated, onScopeDispose, shallowReactive } from 'vue'

import type { Live } from '../realtime/types.ts'

export interface LiveList {
  url: () => string
  live: () => Live | undefined
  every: number | undefined
  /**
   * Ends with the reading of the rows that is under way, or reads the loaded ones anew: after the quiet window of the person's own edit,
   * which a message is never dropped for. Answers with what it has failed with; `hasRows`: there are rows on the screen, old ones.
   */
  read: () => Promise<{ error: unknown; hasRows: boolean } | undefined>
  /** Called each time a request for its rows leaves, right before it: `isAsked`, the person waits for this one. A next page by scrolling does
   *  not count. */
  onSend: (tell: ((isAsked: boolean) => void) | undefined) => void
}

/** `false`: kept alive out of sight. */
export const liveLists: Map<LiveList, boolean> = shallowReactive(new Map())

/** Lasts until the scope ends, as with `watchDirectRead`. */
export function offerList(list: LiveList): void {
  if (import.meta.server || getCurrentScope() === undefined) return
  liveLists.set(list, true)
  onScopeDispose(() => liveLists.delete(list))
  if (getCurrentInstance() === null) return
  onActivated(() => liveLists.set(list, true))
  onDeactivated(() => liveLists.set(list, false))
}
