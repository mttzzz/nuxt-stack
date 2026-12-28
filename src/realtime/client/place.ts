/* THE PLACE. A person looks at one tab, so one connection is enough for a browser: that of the tab seen last. The place is a lock of the
   browser: whoever is shown takes it from the holder, and it is free by itself when the holder is closed or dies. Nothing else passes
   between the tabs. What the place means for the connection is decided in `./life.ts`. */

export interface Place {
  isMine: () => boolean
  /** Whoever has it. */
  take: () => void
  /** When all who stood before are gone. */
  queue: () => void
  /** Given back, or not waited for any more. */
  leave: () => void
}

export interface PlaceEvents {
  won: () => void
  /** Another tab has taken it. */
  lost: () => void
}

/** `undefined`: the browser has no locks, or the page has not come over https. */
export function createPlace(name: string, { won, lost }: PlaceEvents): Place | undefined {
  if (!('locks' in navigator)) return undefined
  const { locks } = navigator
  let turn = 0
  let asked: 'take' | 'queue' | undefined
  let isHeld = false
  /* A frame without an origin of its own, say. Such a tab is alone, and the place is its own. */
  let isRefused = false
  let waiting: AbortController | undefined
  let release: (() => void) | undefined

  function leave(): void {
    turn += 1
    asked = undefined
    isHeld = false
    waiting?.abort()
    release?.()
    waiting = release = undefined
  }

  async function ask(how: 'take' | 'queue'): Promise<void> {
    if (isRefused) return
    leave()
    asked = how
    const own = turn
    waiting = new AbortController()
    try {
      await locks.request(name, how === 'take' ? { steal: true } : { signal: waiting.signal }, () => {
        if (own !== turn) return undefined
        isHeld = true
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        won()
        return held
      })
    } catch (error) {
      if (own !== turn) return
      leave()
      if (error instanceof DOMException && error.name === 'AbortError') lost()
      else isRefused = true
    }
  }

  return {
    isMine: () => isHeld || isRefused,
    take() {
      if (!isHeld && asked !== 'take') void ask('take')
    },
    queue() {
      if (asked === undefined) void ask('queue')
    },
    leave,
  }
}
