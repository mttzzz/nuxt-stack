/* HAS ANYTHING BEEN MISSED? A circle tells only what is published after the tab has joined it. That nothing was published between the
   reading of the data and that moment is shown by the positions which came with the data; after a break Centrifugo itself returns what was
   missed, or says that it cannot. */

import type { Circle, Position } from '../protocol.ts'
import type { RealtimePositions } from '../types.ts'
import { CLOCK, type Clock } from './rereads.ts'
import { sums } from './sums.ts'

export interface Joined {
  position: Position | undefined
  /** The tab came back and asked for what it had missed. */
  wasRecovering: boolean
  recovered: boolean
}

export interface Proof {
  joined: (circle: Circle, how: Joined) => void
  /** A message of the circle: where it stands. */
  heard: (circle: Circle, offset: number | undefined) => void
  left: (circle: Circle) => void
  /** The server has joined the tab to it. */
  isIn: (circle: Circle) => boolean
  /** Which history of the circle its numbers are of. */
  epochOf: (circle: Circle) => string | undefined
  seed: (positions: RealtimePositions) => void
  /** Reads that left after this moment lack nothing the circles have told; `undefined`: not known yet. */
  provenFrom: () => number | undefined
  stop: () => void
}

/* The first reads of a page may still be under way when the connection is up, and one of them may bring the positions: it is waited for no
   longer than this. When nothing is being read nobody will bring them any more. */
const JUDGE_MS = 3000
/* From the end of a read to `seedRealtime`, which a component may call when it is drawn anew. */
const SEED_MS = 50

export interface ProofEvents {
  /** What was published cannot be had any more: since the first read, or during a break. `left`: a circle was taken from the person, and what
   *  the screen shows of it with it. */
  lost: (what: 'start' | 'history' | 'left') => void
  /** It is known where the tab stands. */
  judged: () => void
  /** Ends with the reads that are under way now; `undefined`: there are none. */
  underWay: () => Promise<unknown> | undefined
}

export function createProof({ lost, judged, underWay }: ProofEvents, { now }: Clock = CLOCK): Proof {
  const stands = new Map<Circle, { offset: number; epoch: string | undefined }>()
  const unproven = new Set<Circle>()
  let seeds: RealtimePositions | undefined
  let provenFrom: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function miss(reason: 'start' | 'history'): void {
    sums.count('losses', 1, reason)
    provenFrom = now()
    lost(reason)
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
    if (isMissed) miss('start')
    else if (unproven.size === 0) provenFrom ??= 0
    if (unproven.size === 0) judged()
  }

  function judgeAfter(ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      judge(true)
    }, ms)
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
      const reads = underWay()
      if (reads === undefined) {
        judge(true)
        return
      }
      judgeAfter(JUDGE_MS)
      const own = timer
      void reads.finally(() => {
        if (timer === own) judgeAfter(SEED_MS)
      })
    })
  }

  return {
    joined(circle, { position, wasRecovering, recovered }) {
      stands.set(circle, { offset: position?.offset ?? 0, epoch: position?.epoch })
      /* A break before it was judged brings what was missed since the first joining, and nothing of what was before it. */
      if (!wasRecovering || (recovered && unproven.has(circle))) {
        unproven.add(circle)
        judgeSoon()
        return
      }
      unproven.delete(circle)
      if (!recovered) miss('history')
    },
    heard(circle, offset) {
      const stand = stands.get(circle)
      if (stand && offset !== undefined && offset > stand.offset) stand.offset = offset
    },
    left(circle) {
      stands.delete(circle)
      unproven.delete(circle)
      provenFrom = now()
      lost('left')
    },
    isIn: (circle) => stands.has(circle),
    epochOf: (circle) => stands.get(circle)?.epoch,
    seed(positions) {
      /* Of two reads the first one is the older. */
      seeds = { ...positions, ...seeds }
      if (unproven.size > 0) judgeSoon()
    },
    provenFrom: () => (unproven.size === 0 ? provenFrom : undefined),
    stop() {
      clearTimeout(timer)
      timer = undefined
      unproven.clear()
    },
  }
}
