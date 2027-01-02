/* What a form tells of what a reload has left, and where the quiet word about it stands. */

import { type ComponentInternalInstance, shallowReactive, watch } from 'vue'

import { importQuietly } from '../sentry/runtime/utils/quiet-import.ts'
import type { KeptWork } from './types.ts'

/** Of the state of a form, as `toRaw` gives it. */
const byState = new WeakMap<object, KeptWork>()
/** Of the component that has called `useEditForm`, for a form that is given a copy of the state. */
const byOwner = new WeakMap<ComponentInternalInstance, KeptWork>()
/** Which form of the page draws the word; also where the form stands. */
export const formOf = new WeakMap<KeptWork, HTMLElement>()

/** Whether the handler of that form has not finished. */
export const busyOf = new WeakMap<KeptWork, () => boolean>()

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

type Actions = 'bringBack' | 'insist' | 'undo' | 'understood' | 'isKept'
export type Told = { -readonly [Name in Exclude<keyof KeptWork, Actions>]: KeptWork[Name] }

export const NOTHING: Told = {
  isOffered: false,
  excerpt: '',
  isReturned: false,
  isSent: false,
  hasGaps: false,
  files: [],
  isOutdated: false,
}

export const createWork = (
  actions: Pick<KeptWork, 'undo' | 'isKept'> & Partial<Pick<KeptWork, Actions>>,
): Told & KeptWork => shallowReactive({ ...NOTHING, bringBack() {}, insist() {}, understood() {}, ...actions })

export const isTold = ({ isOffered, isReturned, isSent, hasGaps, isOutdated, files }: KeptWork): boolean =>
  isOffered || isReturned || isSent || hasGaps || isOutdated || files.length > 0

/** Draws the word as soon as there is one; until then its code is not asked for. */
export function tell(work: KeptWork, form?: HTMLElement): () => void {
  let isOver = false
  let erase: (() => void) | undefined
  async function draw(): Promise<void> {
    try {
      const { draw: put } = await importQuietly(() => import('#nuxt-stack/keep/draw'))
      if (!isOver) erase ??= put(work, form)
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
