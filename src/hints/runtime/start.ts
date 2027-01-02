import { useOverlay } from '@nuxt/ui/composables/useOverlay'

import Hint from './hint.vue'

/** Draws the hint beside the project's windows, inside its `UApp`: only there a tooltip knows the delay the project has chosen. */
export function startHints(by: PointerEvent | KeyboardEvent): void {
  useOverlay().create(Hint, { defaultOpen: true, props: { by } })
}
