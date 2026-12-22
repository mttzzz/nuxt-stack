export const EXPIRED = Symbol('expired')

/** Исход работы либо `EXPIRED`, если она не уложилась в срок. Саму работу не отменяет. */
export async function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T | typeof EXPIRED> {
  const { promise: expired, resolve } = Promise.withResolvers<typeof EXPIRED>()
  const timer = setTimeout(resolve, timeoutMs, EXPIRED)
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}
