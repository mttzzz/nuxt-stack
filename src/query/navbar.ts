/* Шапка страницы Nuxt UI и под ней полоска о сбое чтения. */

import UDashboardNavbar from '@nuxt/ui/components/DashboardNavbar.vue'
import { type FunctionalComponent, h } from 'vue'

import ReadNotice from './notice.vue'

const Navbar: FunctionalComponent = Object.assign(
  ((props, { slots }) => [h(UDashboardNavbar, props, slots), h(ReadNotice)]) satisfies FunctionalComponent,
  { inheritAttrs: false },
)

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- проект видит прежний компонент: пропсы и слоты — от Nuxt UI
export default Navbar as unknown as typeof UDashboardNavbar
