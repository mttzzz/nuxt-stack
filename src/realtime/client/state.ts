/* In a file of its own: a part of the package asks for it in portals without live messages too, and must not bring the connection along. */

import { type Ref, shallowReadonly, shallowRef } from 'vue'

/** Is what is on the screen up to date? */
export interface RealtimeState {
  /** `behind`: the connection is lost, or what was missed is still being read; `off`: there are no live messages here, or not yet
   *  (`isStarting`), and the page lives by its own rules. */
  is: 'live' | 'behind' | 'off'
  /** `behind`: since when, by `Date.now()`. */
  since?: number
  /** `off`, and the page has only just been opened or the person has just signed in: whether there are live messages is not known yet. Ten
   *  seconds of the first attempt at most. */
  isStarting?: true
}

export const OFF: RealtimeState = { is: 'off' }

/** Written by `provideRealtime` and what it starts. */
export const state = shallowRef(OFF)

/** For a quiet mark on the page, «данные на 14:02»: not of the connection, but of what the person sees. Nothing has to be said. */
export const useRealtimeState = (): Readonly<Ref<RealtimeState>> => shallowReadonly(state)
