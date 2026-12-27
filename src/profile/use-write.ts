/* ONE WRITE OF A ROW: it runs once at a time, its failure is kept in words beside the control, its success lights the value. */

import { computed, type ComputedRef, shallowRef } from 'vue'

import { createFailureText } from '../errors/index.ts'
import { useProfileContext } from './context.ts'

const failureText = createFailureText()

export interface RowWrite {
  isRunning: ComputedRef<boolean>
  /** Why the last one failed, in words for people. */
  failure: ComputedRef<string | undefined>
  /** `true`: written. A second press while it runs does nothing. Without a row nothing is lit: a code sent or a check saves no value. */
  run: (write: () => Promise<unknown>) => Promise<boolean>
  forget: () => void
}

export function useWrite(row: (() => string) | undefined, fallback = 'Не сохранилось. Попробуйте ещё раз'): RowWrite {
  const { light } = useProfileContext()
  const isRunning = shallowRef(false)
  const error = shallowRef<unknown>()
  return {
    isRunning: computed(() => isRunning.value),
    failure: computed(() =>
      error.value === undefined ? undefined : (failureText(error.value, { fallback, isWrite: true }) ?? fallback),
    ),
    async run(write) {
      if (isRunning.value) return false
      isRunning.value = true
      error.value = undefined
      try {
        await write()
        if (row) light(row())
        return true
      } catch (failure) {
        error.value = failure ?? new Error(fallback)
        return false
      } finally {
        isRunning.value = false
      }
    },
    forget() {
      error.value = undefined
    },
  }
}
