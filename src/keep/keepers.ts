/* WHO HAS SOMETHING TO KEEP OVER A RELOAD. Every page of a portal loads this file, so it holds only what the forms, the tables and the code that
   comes later share. */

import { shallowReactive } from 'vue'

import type { KeptWork } from './types.ts'

export interface Keeper {
  /** Tells it apart on its page, before the reload and after it. `undefined`: cannot be told apart yet. */
  readonly name: () => string | undefined
  /** What a reload must not take; `undefined`: nothing. Called as the page leaves, so typing costs nothing. */
  readonly save: () => unknown
  /** For one that does not wait for its value: called when it is at hand. */
  readonly give?: (value: unknown) => void
}

export const keepers = shallowReactive(new Set<Keeper>())

export const keeping: {
  /** Set by the plugin: never in the unit tests of a project, on the server or with `stack.keep: false`. */
  isOn?: boolean
  /** The package itself is reloading the page. */
  isReloading?: boolean
  /** Brings the code that draws the quiet word at a form, or where all notices stand; that returns how to take it away. */
  draw?: () => Promise<(work: KeptWork, form?: HTMLElement) => () => void>
} = {}
