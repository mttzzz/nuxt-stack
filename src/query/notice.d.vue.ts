/* Declaration of `notice.vue`: the project's type check does not parse third-party `.vue` files. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const ReadNotice: new () => { $props: VNodeProps & AllowedComponentProps & ComponentCustomProps }
export default ReadNotice
