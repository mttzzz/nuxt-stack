/* Shared by `useNewVersion` from project code and the package's client plugin: which of them runs first is not defined. */
import type { BuildStatus } from './watch.ts'

/** `hidden`: nobody has looked at the tab for a while, and it is half a day old or more. */
export type ReloadReason = 'navigation' | 'error' | 'hidden'

export interface NewVersionOptions {
  /**
   * Pods already serve the new build: the project shows a toast or a dialog. `reload` is for a person's click. If a write is in
   * progress, it returns `false`, and the page updates by itself when the write ends; if the write fails, `notify` is called again.
   */
  notify: (update: { reload: () => boolean }) => void
  /**
   * A write the package does not see is in progress, and a reload would cut it off: your own `XMLHttpRequest`, a pause between
   * the steps of an operation. It counts writes via `$fetch` and `fetch` and `/uploads/client` uploads itself.
   */
  isSaving?: (() => boolean) | undefined
  /** `false`: reloading now without asking the person is not allowed, e.g. there are unsaved changes. Not asked on a button click. */
  canReload?: ((reason: ReloadReason) => boolean) | undefined
}

export const state: {
  options?: NewVersionOptions | undefined
  /** `reload` of the build the project has not been told about yet. */
  pending?: (() => boolean) | undefined
  /** Set by the plugin; without it (server and dev) there is nothing to compare against. */
  status?: () => Promise<BuildStatus>
} = {}

/** What a reload would lose though nothing is being written: files chosen and not sent, a recording that runs. While something holds, the
 *  package does not reload the tab on its own; a person's reload gets the browser's own question from whoever holds. */
export const holds = new Set<symbol>()

/** Writes of the tab: how many are in flight, when the last one ended and how many failed. */
export const writes = { inFlight: 0, endedAt: 0, failed: 0 }

/** While a write is in progress the tab does not reload, and after a failed one it won't by itself: the input is still on screen. */
export async function countWrite<T>(write: () => Promise<T>, isSaved: (result: T) => boolean = () => true): Promise<T> {
  let saved = false
  writes.inFlight += 1
  try {
    const result = await write()
    saved = isSaved(result)
    return result
  } finally {
    writes.inFlight -= 1
    writes.endedAt = Date.now()
    if (!saved) writes.failed += 1
  }
}

export function announce(): void {
  const { options, pending } = state
  if (options === undefined || pending === undefined) return
  state.pending = undefined
  options.notify({ reload: pending })
}
