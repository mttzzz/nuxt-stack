/* Declaration of `hint.vue`: the project's type check does not parse third-party `.vue` files. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const Hint: new () => {
  $props: { by: 'mouse' | 'keyboard' } & VNodeProps & AllowedComponentProps & ComponentCustomProps
}
export default Hint
