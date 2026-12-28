/* THE LIFE OF THE CONNECTION, one machine for all browsers:

     parked    closed: the page is frozen, or lies in the cache of the browser
     dialing   an attempt, or the pause before the next one
     live      the server has been heard within the time of a ping
     checking  a person or the network has come back, and the server is asked whether it is there
     closed    for good, by the word of the server

   The events of the browser are hints. An iPhone does not send some of them, `onLine` lies, and a socket that has died in a sleep or in
   another network stays `OPEN`. So every sign of a return is one and the same poke, and what decides is the wall clock against the last
   thing heard. */

import type { Connection } from './connection.ts'
import type { Clock } from './rereads.ts'

export type Phase = 'parked' | 'dialing' | 'live' | 'checking' | 'closed'

export interface Step {
  at: number
  phase: Phase
  why: string
}

/* The server pings every 15 s (`../gate/centrifugo.json`). */
const OVERDUE_MS = 20_000
/* Heard so recently that there is nothing to ask. */
const RECENT_MS = 1000
/* A person who works in the page goes by what it shows, and must not wait for the ping to learn that nothing comes any more. */
const TOUCHED_MS = 10_000
/* An attempt that has not come through by now may hang, and the pause before the next one is up to half a minute. */
const ATTEMPT_MS = 5000
const REVIVE_MS = 5 * 60_000
/* A sleep without any event shows only in a timer that is late. A tab nobody looks at does without. */
const TICK_MS = 5000
const LATE_MS = 10_000

/* Also when the clock has been put back: nothing is known then. */
const isOlder = (at: number, ms: number, now: number): boolean => now - at > ms || at > now

/** The server has been silent for longer than it can be. */
export const isOverdue = (heardAt: number, now: number): boolean => isOlder(heardAt, OVERDUE_MS, now)

export interface LifeEvents {
  step: (step: Step) => void
  /** A person looks at the page again. */
  back: (why: string) => void
}

export interface Life {
  /** What the SDK says of the connection. */
  turned: (state: 'on' | 'connecting' | 'off', why: string) => void
  /** Anything has come from the server, a ping included. */
  heard: () => void
  stop: () => void
}

export type Link = Pick<Connection, 'restart' | 'pause' | 'resume' | 'revive' | 'probe' | 'heardAt' | 'triedAt'>

export function watchLife(link: () => Link | undefined, { step, back }: LifeEvents, { now }: Pick<Clock, 'now'>): Life {
  let phase: Phase | undefined
  let closedAt = now()
  let tickedAt = now()
  let ticking: ReturnType<typeof setInterval> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined

  function enter(next: Phase, why: string): void {
    clearTimeout(deadline)
    if (next === phase) return
    phase = next
    step({ at: now(), phase, why })
  }

  function dial(why: string): void {
    enter('dialing', why)
    link()?.restart()
  }

  function poke(why: string): void {
    const own = link()
    if (!own) return
    if (phase === 'parked') own.resume()
    else if (phase === 'closed') {
      if (isOlder(closedAt, REVIVE_MS, now())) own.revive()
    } else if (phase === 'dialing') {
      if (isOlder(own.triedAt(), ATTEMPT_MS, now())) dial(why)
    } else if (isOverdue(own.heardAt(), now())) dial(why)
    else if (phase === 'live' && isOlder(own.heardAt(), RECENT_MS, now())) {
      enter('checking', why)
      deadline = setTimeout(() => {
        dial('no answer')
      }, own.probe())
    }
  }

  function comeBack(why: string): void {
    poke(why)
    back(why)
  }

  function park(why: string): void {
    if (phase === 'closed' || phase === 'parked') return
    enter('parked', why)
    link()?.pause()
  }

  function tick(): void {
    const isLate = isOlder(tickedAt, TICK_MS + LATE_MS, now())
    tickedAt = now()
    const own = link()
    if (isLate) comeBack('late timer')
    else if (phase === 'live' && own && isOverdue(own.heardAt(), now())) dial('silence')
  }

  function look(): void {
    clearInterval(ticking)
    if (document.visibilityState === 'hidden') return
    tickedAt = now()
    ticking = setInterval(tick, TICK_MS)
  }

  const listeners = new AbortController()
  const { signal } = listeners
  function listen(target: EventTarget, type: string, listener: (why: string) => void): void {
    target.addEventListener(
      type,
      () => {
        listener(type)
      },
      { signal },
    )
  }
  /* Only a connection that is believed: an attempt under way is left alone, or the clicks of a crowd would cut off its return. */
  function touch(why: string): void {
    const own = link()
    if (phase === 'live' && own && isOlder(own.heardAt(), TOUCHED_MS, now())) poke(why)
  }
  listen(document, 'visibilitychange', (why) => {
    look()
    if (document.visibilityState !== 'hidden') comeBack(why)
  })
  listen(document, 'freeze', park)
  listen(window, 'pagehide', park)
  listen(document, 'resume', comeBack)
  listen(window, 'pageshow', comeBack)
  listen(window, 'focus', poke)
  listen(window, 'online', poke)
  listen(window, 'pointerdown', touch)
  listen(window, 'keydown', touch)
  /* Not in Safari and Firefox. */
  const network: unknown = Reflect.get(navigator, 'connection')
  if (network instanceof EventTarget) listen(network, 'change', poke)
  look()

  return {
    turned(state, why) {
      if (state === 'off') {
        if (phase === 'parked') return
        closedAt = now()
        enter('closed', why)
      } else enter(state === 'on' ? 'live' : 'dialing', why)
    },
    heard() {
      if (phase === 'checking') enter('live', 'answered')
    },
    stop() {
      clearInterval(ticking)
      clearTimeout(deadline)
      listeners.abort()
    },
  }
}
