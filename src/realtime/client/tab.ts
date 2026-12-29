/* WHAT IS ASKED OF THE TAB BEFORE ITS MACHINERY IS THERE, and after. `./machine.ts` with all it imports comes with the SDK, for a signed-in
   person and after the first screen; whatever stands here and in `./index.ts` is paid for by a guest on the sign-in page too. */

import type { Centrifuge } from 'centrifuge'
import { shallowRef } from 'vue'

import type { RealtimePositions } from '../types.ts'
import type { StreamEnd } from './join-stream.ts'
import type { Step } from './life.ts'
import type { Machine } from './machine.ts'

/** The server sends what the common type of the topics says. */
export type Listener = (data: never) => void

/* One connection for a tab, whoever asks. Nothing of this is touched on the server, where it would be shared by all visitors. */
export const isBrowser = typeof window !== 'undefined'
export const tab: {
  machine?: Machine | undefined
  /** Given with the first read, before the connection is there. */
  seeds?: RealtimePositions | undefined
} = {}
export const steps: Step[] = []
export const client = shallowRef<Centrifuge>()
export const listeners = new Map<string, Set<Listener>>()
/** By how many components each is shown; `0`: left, and the machinery does not know of it yet. */
export const openItems = new Map<string, number>()
/** Joined before the machinery was there, and empty from then on. */
export const streams = new Map<
  string,
  { left: (why: StreamEnd) => void; start: (machine: Pick<Machine, 'join'>) => void }
>()
/** Another person, or nobody. */
export function closeStreams(): void {
  for (const { left } of streams.values()) queueMicrotask(() => left('closed'))
  streams.clear()
}
