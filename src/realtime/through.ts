/* THROUGH WHOSE CIRCLE a message has come, and whether that concerns a query which names its circles. Pure: the tab and the inspection. */

import type { Circle } from './protocol.ts'
import type { LivePart, LiveThrough } from './types.ts'

export const isThrough = (part: LivePart): part is LiveThrough => typeof part === 'object' && 'table' in part

export const tableOf = (part: LivePart): string =>
  typeof part === 'string' ? part : isThrough(part) ? part.table : part[0]

/** The circles a part names; none: the plain name of a table, or a row. */
export const circlesOf = (part: LivePart): readonly Circle[] => (isThrough(part) ? [part.of].flat() : [])

/** The circle a message has come through, and those the tab is in. */
export interface Way {
  circle: Circle
  isIn: (circle: Circle) => boolean
}

/** Of a circle the tab is not in nothing is ever heard, so whoever names one is concerned by any, as by the plain name. */
export function isHeardThrough(part: LivePart, { circle, isIn }: Way): boolean {
  const own = circlesOf(part)
  const isNarrow = own.length > 0 && circle !== 'all' && !circle.startsWith('item/')
  return !isNarrow || own.includes(circle) || !own.every(isIn)
}
