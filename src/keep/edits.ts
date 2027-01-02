/* `useEditForm` OVER A RELOAD: what the form itself carries. The rest comes late (`late/edits.ts`). */

import { type ComponentInternalInstance, getCurrentInstance, getCurrentScope, onScopeDispose, type Ref } from 'vue'

import { keeping, type Route } from './keepers.ts'
import type { KeepFields, KeptWork } from './types.ts'
import { whenAwake } from './wake.ts'
import { createWork } from './work.ts'

export type Version = Date | string | null | undefined

/** A field: what it was changed from, and to. */
export interface Change {
  from: unknown
  to: unknown
}

type Fields = Record<string, unknown>

/** The inside of `useEditForm`. */
export interface EditedRecord {
  state: Fields
  open: Ref<boolean> | undefined
  keep: false | KeepFields | undefined
  /** Of the record; `undefined`: one is being created. */
  name: () => string | undefined
  version: () => Version
  isOlder: (left: Version, right: Version) => boolean
  /** The record as the server knows it. */
  saved: Ref<Fields>
  disputed: Ref<ReadonlyMap<string, unknown>>
  /** What the person has seen in the fields: read, or set. */
  known: (next?: Fields) => Fields
  put: (key: string, value: unknown) => void
  noteDisputes: (next: Fields) => void
}

/** Where it was called. */
export interface Caller {
  owner: ComponentInternalInstance | null
  route: Route | undefined
}

export interface Edits {
  /** The form has a record, or has been opened or closed. */
  look: () => void
  /** What was typed is saved or thrown away. */
  settle: () => void
  /** The form has been filled back, and the person has asked for nothing since: the save is the form's own idea. */
  refusal: () => Error | undefined
}

export function keepEdits(edited: EditedRecord): Partial<Edits> & { work: KeptWork } {
  const work = createWork()
  const edits: Partial<Edits> & { work: KeptWork } = { work }
  if (!keeping.parts) return edits
  const caller: Caller = { owner: getCurrentInstance(), route: keeping.route?.() }
  const scope = getCurrentScope()
  const stop = whenAwake(({ attachEdits }) => {
    const attach = (): void => {
      Object.assign(edits, attachEdits(edited, work, caller))
      edits.look?.()
    }
    if (scope) scope.run(attach)
    else attach()
  })
  if (scope) onScopeDispose(stop)
  return edits
}
