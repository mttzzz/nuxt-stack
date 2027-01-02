/* WHAT A RELOAD OF THE PAGE MUST NOT TAKE and no form of the package holds: the field of a chat, the draft of a wizard, an open window, the tab
   of a card. What stands in `UForm` and `useEditForm` is kept without a line. */

import { getCurrentScope, isReactive, isRef, onScopeDispose, type Ref, toRaw } from 'vue'

import { clone } from '../forms/values.ts'
import { keeping } from './keepers.ts'
import type { KeepFields, KeptWork } from './types.ts'
import { whenAwake } from './wake.ts'
import { createWork, type Work } from './work.ts'

export type { KeepFields, KeptWork } from './types.ts'

export interface KeptOptions<Value> extends KeepFields {
  /**
   * Whether this build still understands it: a schema, a model that is still on the list. What was kept is another build's work, and without an
   * answer it is compared with the first value: a field that is gone or holds something else is dropped, the rest comes back.
   */
  fits?: (value: Value) => boolean
}

export interface KeptValue extends KeptWork {
  /** What stands here now is saved: a reload brings nothing back until it changes again. */
  forget: () => void
  /**
   * Around the write of a form that creates something: `await kept.sending(() => $fetch('/api/orders', { method: 'POST', body }))`. Answered, the
   * draft is done with; refused, it is unfinished again; without an answer the person is told after a reload that he has already sent it.
   * Returns what the call returns.
   */
  sending: <Result>(call: () => Promise<Result>) => Promise<Result>
}

/** A value of the project, as the code that keeps finds it. */
export interface FoundValue {
  key: () => string
  held: object
  options: KeepFields & { fits?: (value: never) => boolean }
  work: Work
  /** With this value it stood at the call. */
  first: unknown
  forget?: () => void
  sending?: KeptValue['sending']
}

/**
 * Keeps a `ref` or a `reactive` over a reload of the page: for this person, in this tab, on this page, for a day at most.
 *
 *     const text = ref('')
 *     useKept(() => `reply-${orderId}`, text)
 *
 * It comes back only if it differs from the value it stands with now: an empty draft, a closed window. It is written as the page leaves, so a
 * large value costs nothing while it changes. Call it before a `watch` that saves. `key` as a function: the component may stay while what it is
 * about changes, and each has its own draft.
 */
export function useKept<Value>(
  key: string | (() => string),
  source: Ref<Value> | (Value & object),
  options: KeptOptions<Value> = {},
): KeptValue {
  const held: object = source
  const read = (): unknown => clone(toRaw(isRef(held) ? held.value : held))
  const work = createWork()
  const found: FoundValue = {
    key: typeof key === 'function' ? key : () => key,
    held,
    options,
    work,
    first: read(),
  }
  const result: KeptValue = Object.assign(work, {
    forget() {
      if (found.forget) found.forget()
      else found.first = read()
    },
    sending: <Result>(call: () => Promise<Result>): Promise<Result> => (found.sending ? found.sending(call) : call()),
  })
  if (!keeping.parts || (!isRef(held) && !isReactive(held))) return result
  const scope = getCurrentScope()
  const stop = whenAwake(({ attachValue }) => {
    if (scope) scope.run(() => attachValue(found))
    else attachValue(found)
  })
  if (scope) onScopeDispose(stop)
  return result
}
