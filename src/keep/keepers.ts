/* WHO HAS SOMETHING TO KEEP OVER A RELOAD. Every page of a portal loads this file, so it holds only what the forms, the tables and the code that
   comes later share. */

import { shallowReactive } from 'vue'

import type { KeepParts } from './types.ts'

export interface Keeper {
  /** Tells it apart on its page, before the reload and after it. `undefined`: cannot be told apart yet. */
  readonly name: () => string | undefined
  /** The address it belongs to; without it that of the tab. They differ while one page leaves and the next one opens. */
  readonly path?: () => string
  /** Of the window it stands in, for a word about it while the window is closed. */
  readonly title?: () => string
  /** What a reload must not take; falsy: nothing. Called as the page leaves, so typing costs nothing. */
  readonly save: () => unknown
  /** For one that does not wait for its value: called when it is at hand. */
  readonly give?: (value: unknown) => void
  /** The form that waits for an answer of the person: he has to see it. */
  readonly asks?: () => HTMLElement | undefined
}

/** What is used of a route. */
export interface Route {
  path: string
  params: object
  query: object
  matched: readonly { path: string; components?: object | null | undefined }[]
}

/* oxlint-disable-next-line typescript/consistent-type-imports -- the type of what comes late */
export type Late = typeof import('./late/index.ts')

export const keepers = shallowReactive(new Set<Keeper>())

export const keeping: {
  /** What the project has switched off. Set by the plugin: never in the unit tests of a project, on the server or with `stack.keep: false`. */
  parts?: KeepParts
  /** That of the page a component stands in; it stays so while the next page opens. */
  route?: () => Route
  /** The person has touched the page, as far as it was heeded. */
  isActed?: boolean
  /** Asks for all that keeps and brings back; `undefined`: it has not come. */
  load?: () => Promise<Late | undefined>
  /** Asked for. */
  late?: Promise<Late | undefined> | undefined
  /** Of `forms/values.ts`. Given only to have that file in the first piece of the page: shared by a page with a form and by what comes late, it would
   *  be one more file on the first screen. */
  clone?: (value: unknown) => unknown
  /** `stack.version: false`: nobody hears the writes, so a form that was sent cannot be told from one that was not. */
  isDeaf?: boolean
  /** ms: when the package itself has begun to reload the page. */
  reloadedAt?: number
} = {}
