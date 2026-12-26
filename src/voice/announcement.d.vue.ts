/* Declaration of `announcement.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

import type { VoicePage } from './client.ts'

declare const VoiceAnnouncement: new () => {
  $props: {
    /** The pages of the portal's menu: an entry whose `to` is not among them is not shown. */
    pages: readonly VoicePage[]
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
}
export default VoiceAnnouncement
