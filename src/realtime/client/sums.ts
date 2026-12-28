/* What this tab counts of itself (`../metrics.ts`): given to the server with the next pass, never by a request of its own. */

import { createSums } from '../sums.ts'

const TIMES = new Set(['fresh', 'behind'])

export const sums = createSums((name) => TIMES.has(name))
