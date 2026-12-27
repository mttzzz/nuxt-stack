/* A WRITE WHOSE CONTROL SHOWS THE NEW VALUE AT ONCE: a switch, a choice. One write runs at a time; what is pressed meanwhile is not lost
   and not sent beside it: when the write ends, the last wanted value goes, unless it is the one just written. A failure drops the wish,
   and the control goes back to what the portal has. */

import { computed, type ComputedRef, shallowRef } from 'vue'

import { type RowWrite, useWrite } from './use-write.ts'

export interface LatestWrite<T> extends Pick<RowWrite, 'isRunning' | 'failure'> {
  /** What the control shows. */
  shown: ComputedRef<T>
  set: (value: T) => Promise<void>
}

export function useLatestWrite<T>(
  row: () => { id: string; label: string },
  now: () => T,
  save: (value: T) => Promise<unknown>,
): LatestWrite<T> {
  const write = useWrite(row)
  /* Boxed: `undefined` may be a value. */
  const wanted = shallowRef<{ value: T }>()
  const shown = computed(() => (wanted.value === undefined ? now() : wanted.value.value))
  return {
    shown,
    isRunning: write.isRunning,
    failure: write.failure,
    async set(value) {
      if (Object.is(value, shown.value)) return
      wanted.value = { value }
      if (write.isRunning.value) return
      let sent: T
      do {
        sent = wanted.value.value
        // oxlint-disable-next-line no-await-in-loop -- one write of a row at a time
        if (!(await write.run(() => save(sent)))) break
      } while (!Object.is(wanted.value.value, sent))
      wanted.value = undefined
    },
  }
}
