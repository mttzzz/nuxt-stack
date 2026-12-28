/* The row an address names comes into sight and is lit for a moment. */

import { onBeforeUnmount, onMounted, type Ref, shallowRef, watch } from 'vue'

/* The frame of a section grows from its tile first, and a page that opens goes to its top: a scroll during that would be lost. */
const SETTLED_MS = 300
const POINTED_MS = 2400

/** `named`: the row, once its data is here. `onPoint`: it is about to come into sight. */
export function usePointed(
  root: Readonly<Ref<HTMLElement | null>>,
  named: Readonly<Ref<string | undefined>>,
  onPoint?: (id: string) => void,
): Readonly<Ref<string | undefined>> {
  const pointed = shallowRef<string>()
  let timers: ReturnType<typeof setTimeout>[] = []
  function stop(): void {
    for (const timer of timers) clearTimeout(timer)
  }
  function point(id: string | undefined): void {
    stop()
    pointed.value = id
    if (id === undefined) return
    onPoint?.(id)
    timers = [
      setTimeout(() => {
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
        root.value?.querySelector(`[data-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior })
      }, SETTLED_MS),
      setTimeout(() => (pointed.value = undefined), POINTED_MS),
    ]
  }
  onMounted(() => point(named.value))
  watch(named, point)
  onBeforeUnmount(stop)
  return pointed
}
