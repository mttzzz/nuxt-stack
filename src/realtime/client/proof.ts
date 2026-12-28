/* HAS ANYTHING BEEN MISSED? A circle tells only what is published after the tab has joined it. That nothing was published between the
   reading of the data and that moment is shown by the positions which came with the data; after a break Centrifugo itself returns what was
   missed, or says that it cannot. */

import type { Circle, Position } from '../protocol.ts'
import type { RealtimePositions } from '../types.ts'
import { AUDIENCE, CLOCK, type Clock } from './rereads.ts'

export interface Joined {
  position: Position | undefined
  /** The tab came back and asked for what it had missed. */
  wasRecovering: boolean
  recovered: boolean
}

export interface Proof {
  joined: (circle: Circle, how: Joined) => void
  /** A message of the circle: where it stands, and how many hear it. */
  heard: (circle: Circle, offset: number | undefined, n: number | undefined) => void
  left: (circle: Circle) => void
  /** Which history of the circle its numbers are of. */
  epochOf: (circle: Circle) => string | undefined
  seed: (positions: RealtimePositions) => void
  /** Reads that left after this moment lack nothing the circles have told; `undefined`: not known yet. */
  provenFrom: () => number | undefined
  stop: () => void
}

/* The first read of a page may still be under way when the connection is up. A page that gives no positions is judged after it. */
const JUDGE_MS = 3000

export interface ProofEvents {
  /** What was published cannot be had any more, for `n` tabs at the same moment. */
  lost: (n: number) => void
  /** It is known where the tab stands. */
  judged: () => void
}

export function createProof({ lost, judged }: ProofEvents, { now }: Pick<Clock, 'now'> = CLOCK): Proof {
  const stands = new Map<Circle, { offset: number; epoch: string | undefined }>()
  const audience = new Map<Circle, number>()
  const unproven = new Set<Circle>()
  let seeds: RealtimePositions | undefined
  let provenFrom: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function miss(n: number): void {
    provenFrom = now()
    lost(n)
  }

  /** The circles joined so far against the positions; without them only when there is nothing more to wait for. */
  function judge(isLast: boolean): void {
    let isMissed = false
    for (const circle of unproven) {
      const seed = seeds?.[circle]
      if (seeds === undefined && !isLast) continue
      const stand = stands.get(circle)
      unproven.delete(circle)
      if (seed === undefined || stand?.epoch !== seed.epoch || stand.offset > seed.offset) isMissed = true
    }
    if (isMissed) miss(1)
    else if (unproven.size === 0) provenFrom ??= 0
    if (unproven.size === 0) judged()
  }

  /* The circles of a connection are joined one after another in one task. */
  let isJudging = false
  function judgeSoon(): void {
    if (isJudging) return
    isJudging = true
    queueMicrotask(() => {
      isJudging = false
      judge(false)
      if (unproven.size === 0 || timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        judge(true)
      }, JUDGE_MS)
    })
  }

  return {
    joined(circle, { position, wasRecovering, recovered }) {
      const before = stands.get(circle)
      stands.set(circle, { offset: position?.offset ?? 0, epoch: position?.epoch })
      if (!wasRecovering) {
        unproven.add(circle)
        judgeSoon()
        return
      }
      unproven.delete(circle)
      if (recovered) return
      /* The same stream: this tab was away for longer than the history is kept, alone. A new one: the server has lost the history, and
         everybody who hears the circle is about to read. */
      miss(before?.epoch === position?.epoch ? 1 : Math.max(AUDIENCE, ...audience.values()))
    },
    heard(circle, offset, n) {
      if (n !== undefined) audience.set(circle, n)
      const stand = stands.get(circle)
      if (stand && offset !== undefined && offset > stand.offset) stand.offset = offset
    },
    left(circle) {
      stands.delete(circle)
      audience.delete(circle)
      unproven.delete(circle)
    },
    epochOf: (circle) => stands.get(circle)?.epoch,
    seed(positions) {
      /* Of two reads the first one is the older. */
      seeds = { ...positions, ...seeds }
      if (unproven.size > 0) judgeSoon()
    },
    provenFrom: () => (unproven.size === 0 ? provenFrom : undefined),
    stop() {
      clearTimeout(timer)
      unproven.clear()
    },
  }
}
