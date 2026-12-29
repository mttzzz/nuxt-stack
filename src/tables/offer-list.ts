import { getCurrentInstance, getCurrentScope, onActivated, onDeactivated, onScopeDispose } from 'vue'

import { type LiveList, liveLists } from './live-lists.ts'

/** Lasts until the scope ends, as with `watchDirectRead`. */
export function offerList(list: LiveList): void {
  if (import.meta.server || getCurrentScope() === undefined) return
  liveLists.set(list, true)
  onScopeDispose(() => liveLists.delete(list))
  if (getCurrentInstance() === null) return
  onActivated(() => liveLists.set(list, true))
  onDeactivated(() => liveLists.set(list, false))
}
