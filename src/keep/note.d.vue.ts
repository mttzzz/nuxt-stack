/* Declaration of `note.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

import type { KeptWork } from './types.ts'

export interface KeptNoteProps {
  /** What `useKept` returned, or `kept` of `useEditForm`. */
  of: KeptWork
}

declare const KeptNote: new () => {
  $props: KeptNoteProps & VNodeProps & AllowedComponentProps & ComponentCustomProps
}
export default KeptNote
