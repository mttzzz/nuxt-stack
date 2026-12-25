/* The Nuxt UI page header and, under it, the read failure banner. */

import UDashboardNavbar from '@nuxt/ui/components/DashboardNavbar.vue'
import { type FunctionalComponent, h } from 'vue'

import ReadNotice from './notice.vue'

const Navbar: FunctionalComponent = Object.assign(
  ((props, { slots }) => [h(UDashboardNavbar, props, slots), h(ReadNotice)]) satisfies FunctionalComponent,
  { inheritAttrs: false },
)

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the project sees the former component: props and slots come from Nuxt UI
export default Navbar as unknown as typeof UDashboardNavbar
