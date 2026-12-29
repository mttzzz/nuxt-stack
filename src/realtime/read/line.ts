/* THE NEXT RUN, NEVER THE RUNNING ONE. Whoever comes while a query runs waits for the run after it, together with all who come meanwhile. A
   run starts after everybody who gets its answer has come, so the answer is never older than the question: nothing is kept, and there is
   nothing to drop. */

import { setTimeout as sleep } from 'node:timers/promises'

import { createAppError } from '../../errors/server.ts'
import { EXPIRED, withDeadline } from '../../server/deadline.ts'
import { isShuttingDown } from '../../server/shutdown.ts'
import { outside } from '../outside.ts'
import { say } from '../../words/errors/index.ts'
import type { Slots } from '../slots.ts'

export const RUN_MS = 30_000

interface Batch<Item, Value> {
  items: Item[]
  since: number
  answer: PromiseWithResolvers<Value>
}

export interface LineOptions<Item, Value> {
  run: (items: readonly Item[], key: string) => Promise<Value>
  /** How far apart the runs of one key start. */
  gapOf?: (key: string) => number
  /** How long the first of a crowd waits for the others. */
  gatherOf?: (key: string) => number
  slotsOf?: (key: string) => Slots
  /** Items of one run; the rest go with the next one, in the order they came. */
  max?: number
  /** A run that hangs lets the next one go after so long. */
  runMs?: number
  /** Before those who waited for it learn of it. */
  failed?: (error: unknown, items: readonly Item[]) => void
}

/** Answers `wait(key, item)`: the value of a run that starts after the call, for this item among others. */
export function createLine<Item, Value>({
  run,
  gapOf = () => 0,
  gatherOf = () => 0,
  slotsOf,
  max = Number.POSITIVE_INFINITY,
  runMs = RUN_MS,
  failed,
}: LineOptions<Item, Value>): (key: string, item: Item) => Promise<Value> {
  const lines = new Map<string, Batch<Item, Value>[]>()

  async function runOne(key: string, batches: Batch<Item, Value>[]): Promise<void> {
    const slots = slotsOf?.(key)
    await slots?.take()
    const { items, answer } = batches.shift()!
    try {
      const value = await withDeadline(run(items, key), runMs)
      if (value === EXPIRED) {
        throw createAppError({ statusCode: 503, code: 'READ_TOO_SLOW', message: say.refusals.READ_TOO_SLOW })
      }
      answer.resolve(value)
    } catch (error) {
      failed?.(error, items)
      answer.reject(error)
    } finally {
      slots?.release()
    }
  }

  /* One run after another while somebody waits; the line is forgotten when the pause after the last one is over. A pod that stops makes no
     pauses. */
  async function work(key: string, batches: Batch<Item, Value>[]): Promise<void> {
    while (batches.length > 0) {
      const gather = batches[0]!.since + gatherOf(key) - performance.now()
      /* oxlint-disable-next-line no-await-in-loop -- one after another on purpose */
      if (gather > 0 && !isShuttingDown()) await sleep(gather)
      const startedAt = performance.now()
      /* oxlint-disable-next-line no-await-in-loop */
      await runOne(key, batches)
      const pause = startedAt + gapOf(key) - performance.now()
      /* oxlint-disable-next-line no-await-in-loop */
      if (pause > 0 && !isShuttingDown()) await sleep(pause)
    }
    lines.delete(key)
  }

  return (key, item) => {
    const known = lines.get(key)
    const batches = known ?? []
    let batch = batches.at(-1)
    if (batch === undefined || batch.items.length >= max) {
      batch = { items: [], since: performance.now(), answer: Promise.withResolvers() }
      batches.push(batch)
    }
    batch.items.push(item)
    if (known === undefined) {
      lines.set(key, batches)
      /* Of whoever came first it has nothing but the item: it is as much for the others. */
      void outside(work, key, batches)
    }
    return batch.answer.promise
  }
}
