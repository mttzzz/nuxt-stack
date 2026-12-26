/* A SERVER THAT SAYS NOTHING. The strip of the project stands over the page, behind a card or a panel: they say it themselves. */

import { onScopeDispose, type Ref, shallowRef, watch } from 'vue'

/* As long as the strip of the package waits before it speaks. */
const SLOW_MS = 10_000

/** Whether the answer has been awaited for so long that a person should be told. */
export function useSlow(isWaiting: () => boolean): Readonly<Ref<boolean>> {
  const isSlow = shallowRef(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(
    isWaiting,
    (waiting) => {
      clearTimeout(timer)
      isSlow.value = false
      if (!waiting) return
      timer = setTimeout(() => {
        isSlow.value = true
      }, SLOW_MS)
    },
    { immediate: true },
  )
  onScopeDispose(() => clearTimeout(timer))
  return isSlow
}
