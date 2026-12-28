import { computed, type ComputedRef, shallowRef, watch } from 'vue'

import type { ProfileSection } from './types.ts'

type Failure = NonNullable<ProfileSection['failure']>

interface Tried {
  failure: () => Failure | undefined
  /** Nothing to show yet, and no word of a failure: it is read, for the first time or anew. */
  isWaiting: () => boolean
  /** The words and the button have gone for good. */
  onCured?: () => void
}

export interface Retry {
  /** What went wrong, also while it is tried anew. */
  failure: ComputedRef<Failure | undefined>
  isRetrying: ComputedRef<boolean>
  retry: () => Promise<void>
}

/* A FAILURE STANDS UNTIL IT IS CURED. A read without data forgets its error the moment it is tried anew, by the person or by the strip over
   the page: the words and «Повторить» would give way to a skeleton, with the focus of the keyboard, and come back when it fails again. */
export function useRetry({ failure: found, isWaiting, onCured }: Tried): Retry {
  const last = shallowRef<Failure>()
  const isPressed = shallowRef(false)
  const failure = computed(() => found() ?? (isWaiting() ? last.value : undefined))
  /* Before the drawing, not at each change: a portal may take the failure away and say «на пути» one after the other. */
  watch(
    [found, isWaiting],
    ([own, isStill]) => {
      if (own || !isStill) last.value = own
    },
    { immediate: true },
  )

  async function retry(): Promise<void> {
    const own = found()
    if (!own || isPressed.value) return
    isPressed.value = true
    try {
      await own.retry()
    } finally {
      isPressed.value = false
    }
  }
  if (onCured) {
    watch(
      failure,
      (now, before) => {
        if (before && !now) onCured()
      },
      { flush: 'post' },
    )
  }
  return { failure, isRetrying: computed(() => failure.value !== undefined && (isPressed.value || !found())), retry }
}
