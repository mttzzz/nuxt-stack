import { rootCauseMessage } from '../postgres/root-cause.ts'

/** Traversal by a fixed-width pool: whoever is free takes the next item. `Promise.all` over the whole list would send a thousand
 *  requests in one go and hit the storage limits. */
export async function forEachPooled<T>(
  items: readonly T[],
  width: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  /* One iterator is shared by all, and `fromAsync` takes the next item from it after finishing the previous one. */
  const queue = items.values()
  await Promise.all(Array.from({ length: width }, () => Array.fromAsync(queue, (item) => run(item))))
}

/** Same, but a failure on one item does not stop the rest: one error for all, at the end. `what` is the start of its text. */
export async function settlePooled<T>(
  what: string,
  items: readonly T[],
  width: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  const failures: unknown[] = []
  await forEachPooled(items, width, async (item) => {
    try {
      await run(item)
    } catch (error) {
      failures.push(error)
    }
  })
  if (failures.length > 0) {
    const share = `${String(failures.length)} из ${String(items.length)}`
    throw new AggregateError(
      failures,
      `${what}: не удалось ${share}, первая причина — ${rootCauseMessage(failures[0])}`,
    )
  }
}
