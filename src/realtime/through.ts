/* HOW A MESSAGE HAS COME, through whose circle and of which days, and whether that concerns a query which names them. Pure: the tab and the
   inspection. */

import { type Days, isAmong } from './days.ts'
import type { Circle } from './protocol.ts'
import type { LivePart, NarrowTable } from './types.ts'

export const isNarrow = (part: LivePart): part is NarrowTable => typeof part === 'object' && 'table' in part

export const tableOf = (part: LivePart): string =>
  typeof part === 'string' ? part : isNarrow(part) ? part.table : part[0]

/** The circles a part names; none: it hears of the table through any. */
export const circlesOf = (part: LivePart): readonly Circle[] => (isNarrow(part) ? [part.of ?? []].flat() : [])

/** The circle a message has come through, and those the tab is in. */
export interface Way {
  circle: Circle
  isIn: (circle: Circle) => boolean
  /** Of the rows it speaks of; not said, they may be of any. */
  days?: Days | undefined
}

/** Of a circle the tab is not in nothing is ever heard, so whoever names one is concerned by any, as by the plain name. */
export function isThroughOwn(part: LivePart, { circle, isIn }: Way): boolean {
  const own = circlesOf(part)
  const isOwnOnly = own.length > 0 && circle !== 'all' && !circle.startsWith('item/')
  return !isOwnOnly || own.includes(circle) || !own.every(isIn)
}

export function isConcernedBy(part: LivePart, way: Way): boolean {
  const { days, circle } = way
  const isOfOwnDays =
    days === undefined ||
    !isNarrow(part) ||
    part.days === undefined ||
    circle.startsWith('item/') ||
    isAmong(days, part.days)
  return isOfOwnDays && isThroughOwn(part, way)
}
