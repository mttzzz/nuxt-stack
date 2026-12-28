/* A NOTICE RINGS ONCE IN A BROWSER, however many tabs hear it: two windows side by side, a tab hidden a moment ago, one that has come back
   and is told what it missed. Between those that hear it together a lock of the notice chooses; to those that hear it later the browser
   has kept that it has rung. */

/* What one process keeps is seen by another only after a while, even under a lock. */
const HELD_MS = 5000
/* The tab that is looked at goes before one that was left a moment ago. */
const AFTER_MS = 1000
const PREFIX = 'nuxt-stack:rang:'
/* Longer than a circle keeps its history. */
const KEPT_MS = 600_000

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Has it rung already? From now on it has. */
function wasRung(name: string): boolean {
  try {
    const now = Date.now()
    const isKept = localStorage.getItem(name) !== null
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX) && !(Math.abs(now - Number(localStorage.getItem(key))) < KEPT_MS)) {
        localStorage.removeItem(key)
      }
    }
    if (!isKept) localStorage.setItem(name, String(now))
    return isKept
  } catch {
    /* A browser that keeps nothing: rather twice than never. */
    return false
  }
}

/** `key`: the same in every tab. `isFirst`: this tab has the place of the browser (`./place.ts`). */
export async function ringOnce(key: string, isFirst: boolean, ring: () => void): Promise<void> {
  const name = PREFIX + key
  if (!isFirst) await wait(AFTER_MS)
  if (!('locks' in navigator)) {
    if (!wasRung(name)) ring()
    return
  }
  try {
    await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
      if (lock === null || wasRung(name)) return
      ring()
      await wait(HELD_MS)
    })
  } catch {
    /* No locks for this page: it is alone. */
    ring()
  }
}
