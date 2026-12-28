/* Declaration of `menu.vue`: the project's type check does not parse third-party `.vue` files. */

import type { AllowedComponentProps, ComponentCustomProps, MaybeRefOrGetter, VNodeProps } from 'vue'

import type { VoicePage } from './client.ts'
import type { VoiceAttachment } from './types.ts'

declare const VoiceMenu: new () => {
  $props: {
    /** What the footer slot of `UDashboardSidebar` gives. */
    collapsed?: boolean | undefined
    /** For a header, in a portal without a sidebar: two icons in a row, the card opens under them. */
    bar?: boolean | undefined
    /** The pages of the menu: «О какой странице» offers them, and a news entry is shown only if its `to` is on one of them. */
    pages: readonly VoicePage[]
    /** What is on the screen now, to go with a message: asked when the panel opens. */
    attach?: MaybeRefOrGetter<readonly VoiceAttachment[]> | undefined
    /** The address of the feed. */
    feed?: string | undefined
    /** A sentence of the portal's own in the greeting of an empty chat: what is written elsewhere. */
    greeting?: string | undefined
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
}
export default VoiceMenu
