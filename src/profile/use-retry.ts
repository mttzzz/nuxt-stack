import { computed, type ComputedRef, shallowRef, type ShallowRef, watch } from 'vue'

import type { ProfileSection } from './types.ts'

type Failure = NonNullable<ProfileSection['failure']>

interface Tried {
  failure: () => Failure | undefined
  /** Nothing to show yet, and no word of a failure: it is read, for the first time or anew. */
  isWaiting: () => boolean
  /** The section of these words stands opened over the place they are drawn in. */
  isOpen?: () => boolean
  /** The block of the words and «Повторить», and what takes the focus from it when it goes. */
  focus?: { from: Readonly<ShallowRef<HTMLElement | null>>; to: Readonly<ShallowRef<HTMLElement | null>> }
}

export interface Retry {
  /** What went wrong, also while it is tried anew. */
  failure: ComputedRef<Failure | undefined>
  isRetrying: ComputedRef<boolean>
  retry: () => Promise<void>
}

/* A FAILURE STANDS UNTIL IT IS CURED. A read without data forgets its error the moment it is tried anew, by the person or by the strip over
   the page: the words and «Повторить» would give way to a skeleton, with the focus of the keyboard, and come back when it fails again. */
export function useRetry({ failure: found, isWaiting, isOpen, focus }: Tried): Retry {
  const last = shallowRef<Failure>()
  const isPressed = shallowRef(false)
  const failure = computed(() => found() ?? (isWaiting() ? last.value : undefined))
  /* Before the drawing, not at each change: a portal may take the failure away and say «на пути» one after the other.
     Kept are the words said with the section closed: a portal may give them for the opened section alone, and takes those back with the
     closing, though the read goes on. */
  watch(
    [found, isWaiting, () => isOpen?.() === true],
    ([own, isStill, isOpened]) => {
      if (own ? !isOpened : !isStill) last.value = own
    },
    { immediate: true },
  )

  /* Safari does not focus a pressed button: the press stands for the focus until the person presses elsewhere. `isPressed` will not do:
     the data may come after the promise of `retry` has ended. */
  let isHeld = false
  const letGo = (): void => {
    isHeld = false
  }

  async function retry(): Promise<void> {
    if (focus) {
      isHeld = true
      document.addEventListener('pointerdown', letGo, { capture: true, once: true })
    }
    const own = found()
    if (!own || isPressed.value) return
    isPressed.value = true
    try {
      await own.retry()
    } finally {
      isPressed.value = false
    }
  }
  if (focus) {
    /* Before the drawing, while the button is there to be asked about. */
    watch(failure, (now, before) => {
      if (!before || now) return
      const active = document.activeElement
      const to = focus.to.value
      if (focus.from.value?.contains(active) || (isHeld && active?.contains(to))) to?.focus({ preventScroll: true })
      isHeld = false
    })
  }
  return { failure, isRetrying: computed(() => failure.value !== undefined && (isPressed.value || !found())), retry }
}
