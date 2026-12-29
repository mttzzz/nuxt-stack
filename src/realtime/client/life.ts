/* THE LIFE OF THE CONNECTION, one machine for all browsers:

     parked    closed: the page is frozen, or lies in the cache of the browser, or has been out of sight for a while and another tab of the
               browser is connected instead
     dialing   an attempt, or the pause before the next one
     live      the server has been heard within the time of a ping
     checking  a person or the network has come back, and the server is asked whether it is there
     closed    for good, by the word of the server

   The events of the browser are hints. An iPhone does not send some of them, `onLine` lies, and a socket that has died in a sleep or in
   another network stays `OPEN`. So every sign of a return is one and the same poke, and what decides is the wall clock against the last
   thing heard.

   The place of the browser (`./place.ts`) belongs to the tab seen last, and only its holder stays connected out of sight. A tab that is
   seen is connected with the place or without it: of two windows side by side one has none. And so is a tab that follows a stream, the
   answer of a model a person has asked for before he went to another tab: out of sight it stays connected, without taking the place. */

import type { Connection } from './connection.ts'
import type { Place, PlaceEvents } from './place.ts'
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
/* Whoever goes back and forth between two tabs finds both of them connected. */
const AWAY_MS = 60_000
/* A sleep without any event shows only in a timer that is late. A tab nobody looks at does without. */
const TICK_MS = 5000
const LATE_MS = 10_000

/* Also when the clock has been put back: nothing is known then. */
const isOlder = (at: number, ms: number, now: number): boolean => now - at > ms || at > now

const isSeen = (): boolean => document.visibilityState !== 'hidden'

/* Then somebody has to hear it even when nobody looks. Chrome does not freeze such a page anyway; any other one is not frozen while it
   waits for a lock, so there no tab waits. */
const mayNotify = (): boolean => typeof Notification !== 'undefined' && Notification.permission === 'granted'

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
  /** Of the tabs of the browser that hear a message this one goes first. */
  isFirst: () => boolean
  /** `heldUntil` answers something else now. */
  held: () => void
  stop: () => void
}

export type Link = Pick<Connection, 'restart' | 'pause' | 'resume' | 'revive' | 'probe' | 'heardAt' | 'triedAt'>

export function watchLife(
  link: () => Link | undefined,
  { step, back }: LifeEvents,
  { now }: Pick<Clock, 'now'>,
  placeOf: (events: PlaceEvents) => Place | undefined = () => undefined,
  /** Not parked for being out of sight before that. */
  heldUntil: () => number = () => 0,
): Life {
  let phase: Phase | undefined
  let hiddenAt: number | undefined
  let resting: ReturnType<typeof setTimeout> | undefined
  /* Frozen, or in the cache of the browser: it could hear nothing with the place. */
  let isAside = false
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

  function park(why: string): void {
    if (phase === 'closed' || phase === 'parked') return
    enter('parked', why)
    link()?.pause()
  }

  const place = placeOf({
    won() {
      if (!isSeen()) poke('place')
    },
    lost() {
      if (isSeen()) return
      stand()
      rest()
    },
  })

  /** Says to the other tabs what this one is. A connection closed for good hears nothing, and gives way. */
  function stand(): void {
    if (phase === 'closed') return
    if (isSeen()) place?.take()
    else if (!isAside && mayNotify()) place?.queue()
  }

  /** By the wall clock too: the tabs of a computer that wakes up do not connect all together. */
  function rest(): boolean {
    if (!place || place.isMine() || hiddenAt === undefined || !isOlder(hiddenAt, AWAY_MS, now())) return false
    const left = heldUntil() - now()
    if (left > 0) {
      clearTimeout(resting)
      resting = setTimeout(rest, left + 1)
      return false
    }
    park('out of sight')
    return true
  }

  function poke(why: string): void {
    const own = link()
    if (!own || rest()) return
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

  function putAside(why: string): void {
    isAside = true
    place?.leave()
    /* An attempt under way ends with the page, or goes on with it: closed in the middle of the handshake it is an error in the console. */
    if (phase !== 'dialing') park(why)
  }

  function takeUp(why: string): void {
    isAside = false
    stand()
    comeBack(why)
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
    clearTimeout(resting)
    if (isSeen()) isAside = false
    stand()
    if (!isSeen()) {
      hiddenAt ??= now()
      resting = setTimeout(rest, AWAY_MS + 1)
      return
    }
    hiddenAt = undefined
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
    if (isSeen()) comeBack(why)
  })
  listen(document, 'freeze', putAside)
  listen(window, 'pagehide', putAside)
  listen(document, 'resume', takeUp)
  listen(window, 'pageshow', takeUp)
  /* Of two windows side by side the holder may be long gone out of sight. */
  listen(window, 'focus', (why) => {
    stand()
    poke(why)
  })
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
        place?.leave()
        enter('closed', why)
        return
      }
      const wasClosed = phase === 'closed'
      enter(state === 'on' ? 'live' : 'dialing', why)
      if (wasClosed) stand()
      /* The SDK has lost the connection of a tab that needs none any more. It is still at it: closed in its next step. */
      if (state === 'connecting') queueMicrotask(rest)
    },
    heard() {
      if (phase === 'checking') enter('live', 'answered')
    },
    isFirst: () => place?.isMine() ?? true,
    held() {
      if (heldUntil() <= now()) rest()
      else if (phase === 'parked' && !isAside) link()?.resume()
      /* A person has just asked for something that comes by it. */
      else if (phase === 'closed') link()?.revive()
    },
    stop() {
      place?.leave()
      clearTimeout(resting)
      clearInterval(ticking)
      clearTimeout(deadline)
      listeners.abort()
    },
  }
}
