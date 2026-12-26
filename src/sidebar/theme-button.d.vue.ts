/* Declaration of `theme-button.vue`: the project's type check does not parse third-party `.vue` files. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const ThemeButton: new () => {
  $props: {
    /** Where the tooltip opens. */
    side?: 'top' | 'right' | 'bottom' | 'left'
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
}
export default ThemeButton
