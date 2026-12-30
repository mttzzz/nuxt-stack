import type { Problem } from './outlet.ts'

/* A logger or console call: where it was called from and with what. */

type Caller = (...args: never[]) => unknown

/** An error whose stack starts with whoever called `caller`. Firefox lacks the method: there the `caller`
 *  frame stays, but the call site below it still tells events apart. */
export function siteOf(caller: Caller): Error {
  const site = new Error('call site')
  Error.captureStackTrace?.(site, caller)
  return site
}

/** The arguments are foreign, and the logger must not crash the caller: a revoked Proxy throws already
 *  on `instanceof`, a getter on read. */
export function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

export const errorAmong = (args: readonly unknown[]): Error | undefined =>
  attempt(() => args.find((arg) => arg instanceof Error))

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Without an `Error`, the cause is the `error` field of the first plain object: `logger.error('шина', { error: text })`. `raw`: how to read a
 *  value unnoticed, where someone watches the reading. */
export function causeAmong(args: readonly unknown[], raw = (value: unknown): unknown => value): unknown {
  return attempt(() => {
    const fields = raw(args.find((arg) => isPlainObject(arg)))
    const cause = isPlainObject(fields) ? raw(fields.error) : undefined
    return typeof cause === 'object' && cause !== null && 'message' in cause ? cause.message : cause
  })
}

/** A line written by a `caller` call. */
export const lineOf = (
  caller: Caller,
  message: string,
  args: unknown[],
  tag?: string,
): Pick<Problem, 'thrown' | 'line'> => ({
  thrown: errorAmong(args),
  line: { tag, message, args, site: siteOf(caller) },
})
