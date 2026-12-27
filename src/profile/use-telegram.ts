/* What the row of Telegram and its window share: reading the state while something is awaited there, and «Проверить». */

import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'

import type { TelegramRow } from './types.ts'
import { useWrite } from './use-write.ts'

/** Nothing signals what a person does in Telegram: read while wanted and the tab is seen, and at once when the person is back. */
export function usePolling(isWanted: () => boolean, read: () => Promise<unknown>, everyMs?: number): void {
  let isReading = false
  let turns: ReturnType<typeof setInterval> | undefined
  async function poll(): Promise<void> {
    if (isReading || !isWanted() || document.visibilityState !== 'visible') return
    isReading = true
    try {
      await read()
    } catch {
      /* Nothing to say of one read: the next turn asks again. */
    } finally {
      isReading = false
    }
  }
  const back = () => void poll()
  onMounted(() => {
    /* Coming back from the Telegram program leaves the tab seen: only the window gets its focus. */
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    if (everyMs !== undefined) turns = setInterval(back, everyMs)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', back)
    window.removeEventListener('focus', back)
    clearInterval(turns)
  })
}

export function useCheck(row: () => TelegramRow) {
  const { run, failure, isRunning } = useWrite(undefined, 'Не получилось проверить')
  const result = shallowRef<{ text: string; isOk: boolean }>()
  /* A verdict on another state no longer holds. */
  watch(
    () => row().state,
    () => (result.value = undefined),
  )
  return {
    result,
    failure,
    isRunning,
    check: () =>
      run(async () => {
        result.value = undefined
        result.value = await row().check?.()
      }),
  }
}
