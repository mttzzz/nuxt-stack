/* Where the word about what a reload has left stands, and which form of the page draws it. */

import { type ComponentInternalInstance, shallowReactive, watch } from 'vue'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keeping } from '../keepers.ts'
import type { KeptWork } from '../types.ts'
import type { Told, Work } from '../work.ts'

/** Of the state of a form, as `toRaw` gives it. */
const byState = new WeakMap<object, KeptWork>()
/** Of the component that has called `useEditForm`, for a form that is given a copy of the state. */
const byOwner = new WeakMap<ComponentInternalInstance, KeptWork>()
/** Which form of the page draws the word; also where the form stands. */
export const formOf = new WeakMap<KeptWork, HTMLElement>()

/** Whether the handler of that form has not finished. */
export const busyOf = new WeakMap<KeptWork, () => boolean>()

/** What has to hear that it has; `true`: the check of the fields has not let it run. */
export const handledOf = new WeakMap<KeptWork, (isRefused: boolean) => void>()

export function register(work: KeptWork, state: object, owner: ComponentInternalInstance | null): void {
  byState.set(state, work)
  if (owner) byOwner.set(owner, work)
}

export function workOf(state: object | undefined, owner: ComponentInternalInstance | null): KeptWork | undefined {
  const own = state && byState.get(state)
  if (own) return own
  for (let at = owner; at; at = at.parent) {
    const work = byOwner.get(at)
    if (work) return work
  }
  return undefined
}

export const NOTHING: Told = {
  isOffered: false,
  excerpt: '',
  isReturned: false,
  isSent: false,
  hasGaps: false,
  missing: [],
  files: [],
  isOutdated: false,
}

/** As `createWork` of the first screen: sharing it would make one more file there. */
const nothing = (): void => {}
export const newWork = (): Work =>
  shallowReactive({
    ...NOTHING,
    bringBack: nothing,
    insist: nothing,
    undo: nothing,
    understood: nothing,
    isKept: () => false,
  })

export const isTold = ({ isOffered, isReturned, isSent, hasGaps, isOutdated, files }: KeptWork): boolean =>
  isOffered || isReturned || isSent || hasGaps || isOutdated || files.length > 0

/** The window a form stands in, and what it is called. */
export const windowOf = (form: HTMLElement): Element | null => form.closest('[role="dialog"]')
export const titleOf = (form: HTMLElement): string => {
  const id = windowOf(form)?.getAttribute('aria-labelledby')
  return (id && document.getElementById(id)?.textContent.trim()) || ''
}

/** Draws the word as soon as there is one; until then its code is not asked for. */
export function tell(work: KeptWork, form?: HTMLElement): () => void {
  let isOver = false
  let erase: (() => void) | undefined
  async function draw(): Promise<void> {
    try {
      const { draw: put } = await importQuietly(() => import('#nuxt-stack/keep/draw'))
      const late = await keeping.late
      if (!isOver && late) erase ??= put(work, late, form)
    } catch {
      /* The code has not come: nothing is said, and nothing was touched. */
    }
  }
  const stop = watch(
    () => isTold(work),
    (isSaid) => {
      if (isSaid && erase === undefined) void draw()
    },
    { immediate: true },
  )
  return () => {
    isOver = true
    stop()
    erase?.()
  }
}
