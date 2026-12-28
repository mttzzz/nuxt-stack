/* In a file of its own: a part of the package asks for it in portals without live messages too, and must not bring the connection along. */

import { type Ref, shallowReadonly, shallowRef } from 'vue'

/** Is what is on the screen up to date? */
export interface RealtimeState {
  /** `behind`: the connection is lost, or what was missed is still being read; `off`: there are no live messages here, or not yet, and the
   *  page lives by its own rules. */
  is: 'live' | 'behind' | 'off'
  /** `behind`: since when, by `Date.now()`. */
  since?: number
}

/** Written by `provideRealtime` alone. */
export const state = shallowRef<RealtimeState>({ is: 'off' })

/** For a quiet mark on the page, «данные на 14:02»: not of the connection, but of what the person sees. Nothing has to be said. */
export const useRealtimeState = (): Readonly<Ref<RealtimeState>> => shallowReadonly(state)
