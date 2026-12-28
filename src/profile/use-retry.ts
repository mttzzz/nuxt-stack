import { computed, type ComputedRef, shallowRef, watch } from 'vue'

import type { ProfileSection } from './types.ts'

type Failure = NonNullable<ProfileSection['failure']>

interface Tried {
  failure: () => Failure | undefined
  /** Nothing to show yet, and no word of a failure: it is read, for the first time or anew. */
  isWaiting: () => boolean
  /** The pressed button has gone for good. */
  onCured?: () => void
}

export interface Retry {
  /** What went wrong, also while it is tried anew. */
  failure: ComputedRef<Failure | undefined>
  isRetrying: ComputedRef<boolean>
  retry: () => Promise<void>
}

/* «ПОВТОРИТЬ» STAYS WHERE IT WAS PRESSED. A read without data forgets its error the moment it is tried anew: the words and the button would
   give way to a skeleton, with the focus of the keyboard, and come back when it fails again. */
export function useRetry({ failure: found, isWaiting, onCured }: Tried): Retry {
  const pressed = shallowRef<Failure>()
  const failure = computed(() => found() ?? (isWaiting() ? pressed.value : undefined))

  async function retry(): Promise<void> {
    const own = found()
    if (!own || pressed.value) return
    pressed.value = own
    try {
      await own.retry()
    } finally {
      /* The answer may reach the screen later than it ends the call: then the watch below has the last word. */
      if (!isWaiting()) pressed.value = undefined
    }
  }
  watch(isWaiting, (isStill) => {
    if (!isStill) pressed.value = undefined
  })
  if (onCured) {
    watch(
      failure,
      (now, before) => {
        if (before && !now) onCured()
      },
      { flush: 'post' },
    )
  }
  return { failure, isRetrying: computed(() => pressed.value !== undefined), retry }
}
