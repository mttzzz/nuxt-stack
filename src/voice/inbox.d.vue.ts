/* Declaration of `inbox.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const VoiceInbox: new () => {
  $props: {
    /** The route of the feed, `/updates` by default: the entry that fulfilled a message opens there. */
    feed?: string | undefined
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
}
export default VoiceInbox
