export const EXPIRED = Symbol('expired')

/** The result of the work, or `EXPIRED` if it did not meet the deadline. Does not cancel the work itself. */
export async function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T | typeof EXPIRED> {
  const { promise: expired, resolve } = Promise.withResolvers<typeof EXPIRED>()
  const timer = setTimeout(resolve, timeoutMs, EXPIRED)
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}
