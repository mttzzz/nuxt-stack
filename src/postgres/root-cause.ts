import { messageOf } from './refused-value.ts'

/* Wrapper chains are short (APIError → DrizzleQueryError → driver error), and the ceiling prevents looping on a cyclic `cause`. */
export const CAUSE_DEPTH = 5

/** Failure cause for the log is the root of the `cause` chain: wrappers sit on top, and the DrizzleQueryError
 *  text carries the whole SQL with parameters, while the real cause (`connect ECONNREFUSED`) is at the very bottom.
 *  The value Postgres quotes in it is not told: `invalid input syntax for type integer: "[Filtered]"`. */
export function rootCauseMessage(error: unknown): string {
  let root = error
  for (let depth = 0; depth < CAUSE_DEPTH && root instanceof Error && root.cause instanceof Error; depth += 1) {
    root = root.cause
  }
  return root instanceof Error ? messageOf(root) : String(root)
}
