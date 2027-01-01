import { getCurrentScope, onScopeDispose } from 'vue'

import { announce, type NewVersionOptions, state } from './state.ts'
import type { BuildStatus } from './watch.ts'

export type { NewVersionOptions, ReloadReason } from './state.ts'
export type { BuildStatus } from './watch.ts'

/**
 * What the package cannot know of a new build's arrival: `isSaving`, `canReload`, or a notice of the project's own. Polling, the full load on the
 * next navigation and, on Nuxt UI, the notice work without this call too. One call per application, in `app.vue`; does nothing on the server
 * and in dev.
 */
export function useNewVersion(options: NewVersionOptions): void {
  /* The server renders `app.vue` too, and module state there is shared by all requests. */
  if (typeof window === 'undefined') return
  state.options = options
  if (getCurrentScope() !== undefined) {
    onScopeDispose(() => {
      if (state.options === options) state.options = undefined
    })
  }
  announce()
}

/**
 * A fresh build check. `outdated` means a different build is out: old code should not apply what the new server
 * sent. `current` if the CDN is silent for 5 s, and also when `latest.json` names a different build but all
 * pods answer with the tab's build: the rollout was rolled back.
 */
export function whenBuildChecked(): Promise<BuildStatus> {
  return state.status?.() ?? Promise.resolve('current')
}
