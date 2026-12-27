/* What a write of the project's own code says about the rows it wrote: postgres.js and Bun.SQL answer with `count`, `returning()` with an
   array. */

import { isFields } from '../errors/fields.ts'

/** `true`: it wrote none. A write that says nothing is taken at its word. */
export const wroteNothing = (answer: unknown): boolean =>
  isFields(answer) && 'count' in answer ? answer.count === 0 : Array.isArray(answer) && answer.length === 0
