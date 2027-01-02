/* Shared by `useNewVersion` from project code and the package's client plugin: which of them runs first is not defined. */
import type { BuildStatus } from './watch.ts'

/** `hidden`: nobody has looked at the tab for a while, and it is half a day old or more. */
export type ReloadReason = 'navigation' | 'error' | 'hidden'

export interface NewVersionOptions {
  /**
   * Instead of the package's notice: pods already serve the new build, and the project shows a toast or a dialog of its own. `reload` is for a
   * person's click. If a write is in progress, it returns `false`, and the page updates by itself when the write ends; if the write fails,
   * `notify` is called again.
   */
  notify?: ((update: { reload: () => boolean }) => void) | undefined
  /**
   * A write the package does not see is in progress, and a reload would cut it off: your own `XMLHttpRequest`, a pause between
   * the steps of an operation. It counts writes via `$fetch` and `fetch`, `/uploads/client` uploads and, with its own notice, the running
   * mutations of vue-query itself.
   */
  isSaving?: (() => boolean) | undefined
  /** `false`: reloading now without asking the person is not allowed, e.g. there are unsaved changes. Not asked on a button click. */
  canReload?: ((reason: ReloadReason) => boolean) | undefined
}

export const state: {
  options?: NewVersionOptions | undefined
  /** The package's own, in a project on Nuxt UI. */
  notice?: NewVersionOptions['notify']
  /** `reload` of the build nobody has been told about yet. */
  pending?: (() => boolean) | undefined
  /** Set by the plugin; without it (server and dev) there is nothing to compare against. */
  status?: () => Promise<BuildStatus>
} = {}

/** What a reload would lose though nothing is being written: files chosen and not sent, a recording that runs. While something holds, the
 *  package does not reload the tab on its own; a person's reload gets the browser's own question from whoever holds. */
export const holds = new Set<symbol>()

/** Writes of the tab: how many are in flight, when the last one ended and how many failed. */
export const writes = { inFlight: 0, endedAt: 0, failed: 0 }

/** Who hears of every write as it starts, with the answer to come: a rejection is no answer at all. */
export const hearers = new Set<(answer: Promise<unknown>) => void>()

/** While a write is in progress the tab does not reload, and after a failed one it won't by itself: the input is still on screen. */
export async function countWrite<T>(write: () => Promise<T>, isSaved: (result: T) => boolean = () => true): Promise<T> {
  let saved = false
  writes.inFlight += 1
  try {
    const answer = write()
    for (const hear of hearers) hear(answer)
    const result = await answer
    saved = isSaved(result)
    return result
  } finally {
    writes.inFlight -= 1
    writes.endedAt = Date.now()
    if (!saved) writes.failed += 1
  }
}

export function announce(): void {
  const { options, notice, pending } = state
  const notify = options?.notify ?? notice
  if (notify === undefined || pending === undefined) return
  state.pending = undefined
  notify({ reload: pending })
}
