/* ONE WRITE OF A ROW: it runs once at a time, its failure is kept in words beside the control, its success lights the value. A failure
   that comes when the control is gone (its section or window closed, another account chosen) is said in a notice instead. */

import { useToast } from '@nuxt/ui/composables/useToast'
import { computed, type ComputedRef, onScopeDispose, shallowRef } from 'vue'

import { createFailureText } from '../errors/index.ts'
import { useProfileContext } from './context.ts'

const failureText = createFailureText()

export interface RowWrite {
  isRunning: ComputedRef<boolean>
  /** Why the last one failed, in words for people. */
  failure: ComputedRef<string | undefined>
  /** `true`: written. A second press while it runs does nothing. */
  run: (write: () => Promise<unknown>) => Promise<boolean>
  forget: () => void
}

export function useWrite(
  /** What is written. Without it nothing is lit and no notice is shown: a code sent or a check saves no value. */
  row: (() => { id: string; label: string }) | undefined,
  fallback = 'Не сохранилось. Попробуйте ещё раз',
  /** For a window, which stays in the page while closed: which opening of it this is, `undefined` while it is closed. */
  opening?: () => number | undefined,
): RowWrite {
  const { light } = useProfileContext()
  const toast = useToast()
  const isRunning = shallowRef(false)
  const error = shallowRef<unknown>()
  const words = (failure: unknown): string => failureText(failure, { fallback, isWrite: true }) ?? fallback
  let isGone = false
  onScopeDispose(() => (isGone = true))
  const here = (): number | undefined => (isGone ? undefined : opening ? opening() : 0)
  return {
    isRunning: computed(() => isRunning.value),
    failure: computed(() => (error.value === undefined ? undefined : words(error.value))),
    async run(write) {
      if (isRunning.value) return false
      isRunning.value = true
      error.value = undefined
      const begun = here()
      try {
        await write()
        if (row) light(row().id)
        return true
      } catch (failure) {
        error.value = failure ?? new Error(fallback)
        if (row && here() !== begun) toast.add({ title: row().label, description: words(error.value), color: 'error' })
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
