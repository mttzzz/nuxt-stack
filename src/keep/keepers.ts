/* WHO HAS SOMETHING TO KEEP OVER A RELOAD. Every page of a portal loads this file, so it holds only what the forms, the tables and the code that
   comes later share. */

import { shallowReactive } from 'vue'

export interface Keeper {
  /** Tells it apart on its page, before the reload and after it. `undefined`: cannot be told apart yet. */
  readonly name: () => string | undefined
  /** What a reload must not take; falsy: nothing. Called as the page leaves, so typing costs nothing. */
  readonly save: () => unknown
  /** For one that does not wait for its value: called when it is at hand. */
  readonly give?: (value: unknown) => void
}

export interface KeepParts {
  /** Plain `UForm`. */
  forms?: false
  /** `useEditForm`. */
  edits?: false
  /** The place in what scrolls, `DataTable` included. */
  scroll?: false
}

export const keepers = shallowReactive(new Set<Keeper>())

export const keeping: {
  /** What the project has switched off. Set by the plugin: never in the unit tests of a project, on the server or with `stack.keep: false`. */
  parts?: KeepParts
  /** ms: when the package itself has begun to reload the page. */
  reloadedAt?: number
} = {}
