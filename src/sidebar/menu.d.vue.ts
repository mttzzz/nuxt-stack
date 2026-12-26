/* Declaration of `menu.vue`: the project's type check does not parse third-party `.vue` files. The props and slots are those of
   `UNavigationMenu`, which is vertical here. */

import type { NavigationMenuItem, NavigationMenuProps, NavigationMenuSlots } from '@nuxt/ui'
import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

type Items = NavigationMenuItem[] | NavigationMenuItem[][]

export type SidebarMenuProps<T extends Items> = Omit<NavigationMenuProps<T>, 'orientation' | 'items' | 'collapsed'> & {
  items?: T
  /** What the slot of `UDashboardSidebar` gives. */
  collapsed?: boolean | undefined
  'onUpdate:modelValue'?: (value: string[] | undefined) => void
}

declare const SidebarMenu: <T extends Items>(
  props: SidebarMenuProps<T> & VNodeProps & AllowedComponentProps & ComponentCustomProps,
  context?: { slots: NavigationMenuSlots<T>; attrs: Record<string, unknown>; emit: () => void },
) => VNode & { __ctx?: { props: SidebarMenuProps<T>; slots: NavigationMenuSlots<T> } }
export default SidebarMenu
