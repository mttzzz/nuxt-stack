/* THE LIFE OF THE PAGE AND ITS CONNECTION: hidden, frozen, asleep, without a network, back from the cache of the browser. The events of
   the browser are hints: an iPhone does not send some of them, `onLine` lies, and a laptop that has slept shows a socket that is long
   dead as open. The truth is the wall clock against the last thing heard from the server. */

import type { Connection } from './connection.ts'
import type { Clock } from './rereads.ts'

/* The server pings every 25 s. */
const OVERDUE_MS = 30_000
/* An attempt that has not come through by now is over, and the next one waits for its turn, up to half a minute. */
const ATTEMPT_MS = 10_000
/* A sleep without any event shows only in a timer. A tab that nobody looks at does without. */
const LOOK_MS = 10_000

/* Also when the clock was put back: nothing is known then. */
const isOlder = (at: number, ms: number, now: number): boolean => now - at > ms || at > now

/** The server has been silent for longer than it can be: the connection is dead, whatever the browser says. */
export const isOverdue = (heardAt: number, now: number): boolean => isOlder(heardAt, OVERDUE_MS, now)

export type Watched = Pick<Connection, 'restart' | 'pause' | 'resume' | 'heardAt' | 'triedAt'> & { isOn: () => boolean }

/** `connection`: absent while there is none. Returns how to stop. */
export function watchLife(connection: () => Watched | undefined, { now }: Pick<Clock, 'now'>): () => void {
  const listeners = new AbortController()
  const { signal } = listeners
  let timer: ReturnType<typeof setInterval> | undefined

  /** The page is alive. `isWanted`: a person has come, or the network has. */
  function look(isWanted: boolean): void {
    const current = connection()
    if (!current) return
    if (current.isOn()) {
      if (isOverdue(current.heardAt(), now())) current.restart()
    } else if (isWanted && isOlder(current.triedAt(), ATTEMPT_MS, now())) current.restart()
  }
  function comeBack(): void {
    connection()?.resume()
    look(true)
  }
  /* The browser itself would cut the socket of a frozen page, and keeps no page with an open one in its cache. */
  const leave = (): void => connection()?.pause()

  function show(): void {
    clearInterval(timer)
    if (document.visibilityState === 'hidden') return
    timer = setInterval(() => {
      look(false)
    }, LOOK_MS)
    comeBack()
  }

  document.addEventListener('visibilitychange', show, { signal })
  document.addEventListener('freeze', leave, { signal })
  document.addEventListener('resume', comeBack, { signal })
  window.addEventListener('pagehide', leave, { signal })
  for (const event of ['pageshow', 'focus', 'online']) window.addEventListener(event, comeBack, { signal })
  show()

  return () => {
    clearInterval(timer)
    listeners.abort()
  }
}
