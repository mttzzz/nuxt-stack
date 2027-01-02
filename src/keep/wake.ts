/* THE PART THAT EVERY PAGE WITH A FORM CARRIES. Nothing is kept until somebody acts, so the code that keeps comes with the first act, or at once if a
   reload has left something. Until then only what stands in the fields is remembered, so that what is typed meanwhile is told from it. */

import { keeping, type Late } from './keepers.ts'

const ACTS = ['pointerdown', 'keydown', 'beforeinput', 'drop']

/** What keeps, once its code is here, and what it has to remember until then. */
const sleepers = new Map<(late: Late) => void, ((target: EventTarget | null) => void) | undefined>()
let late: Late | undefined

async function wake(): Promise<void> {
  late = await (keeping.late ??= keeping.load!())
  /* The next act asks again. */
  if (!late) {
    keeping.late = undefined
    return
  }
  for (const start of sleepers.keys()) start(late)
  sleepers.clear()
}

function act({ target }: Event): void {
  keeping.isActed = true
  for (const note of sleepers.values()) note?.(target)
  if (sleepers.size > 0) void wake()
}

/** Now, if the code is here; returns how to give it up. `note`: somebody is about to act there, and the code is not here. */
export function whenAwake(start: (late: Late) => void, note?: (target: EventTarget | null) => void): () => void {
  if (late) start(late)
  else {
    for (const type of ACTS) addEventListener(type, act, { capture: true, passive: true })
    sleepers.set(start, note)
    if (keeping.isActed || keeping.late) void wake()
  }
  return () => sleepers.delete(start)
}
