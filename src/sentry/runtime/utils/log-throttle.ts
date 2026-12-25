/* Texts can be variable: without a ceiling the keys would pile up in memory. */
const MAX_KEYS = 100

/** Throttle for identical records: `undefined` means stay silent, a number means write;
 *  that many identical ones were swallowed since the previous write. */
export function createLogThrottle(windowMs: number): (key: string) => number | undefined {
  const seen = new Map<string, { at: number; suppressed: number }>()
  return (key) => {
    const now = Date.now()
    const last = seen.get(key)
    if (last !== undefined && now - last.at < windowMs) {
      last.suppressed += 1
      return undefined
    }
    /* Re-inserting moves the key to the end: on overflow the one not written for the longest time is dropped. */
    seen.delete(key)
    seen.set(key, { at: now, suppressed: 0 })
    if (seen.size > MAX_KEYS) {
      const [oldest = key] = seen.keys()
      seen.delete(oldest)
    }
    return last?.suppressed ?? 0
  }
}
