/* Declaration of `top.vue`: the project's type check does not parse third-party `.vue` files. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const SidebarTop: new () => {
  $props: {
    /** What the header slot of `UDashboardSidebar` gives. */
    collapsed?: boolean | undefined
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
  $slots: {
    /** The logo. */
    default?: (props: { collapsed: boolean }) => unknown
  }
}
export default SidebarTop
