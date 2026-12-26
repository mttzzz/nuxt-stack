/* Declaration of `announcements.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const VoiceAnnouncements: new () => { $props: VNodeProps & AllowedComponentProps & ComponentCustomProps }
export default VoiceAnnouncements
