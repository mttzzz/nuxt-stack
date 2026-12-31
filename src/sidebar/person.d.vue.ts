/* Declaration of `person.vue`: the project's type check does not parse third-party `.vue` files. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'
import type { RouteLocationRaw } from 'vue-router'

import type { Failure } from '../errors/index.ts'

/** Asks the server and leads away. A `failure` in the answer (that of `authCall`) or a throw is said in a notice; a dropped connection is tried
 *  again before that. */
export type Leave = () => Promise<{ failure?: Failure | undefined } | void>

declare const SidebarPerson: new () => {
  $props: {
    /** What the footer slot of `UDashboardSidebar` gives. */
    collapsed?: boolean | undefined
    /** In a header instead of a sidebar: the picture alone. */
    bar?: boolean | undefined
    /** The person's own page, with «Выйти» on it. */
    to?: RouteLocationRaw | undefined
    /** The way back from an «enter as» visit; shown only on one. */
    back?: Leave | undefined
    /** «Выйти» beside the name, where there is no page: with `to` it is not shown. */
    exit?: Leave | undefined
    /** The name people know the person by, when the session has another. Without it the name of the session, or the e-mail. */
    name?: string | undefined
    /** The picture, when the session has none. */
    image?: string | null | undefined
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
  $slots: {
    /** At the right end of the line, beside the link: a balance, say. Not while collapsed or in a header. */
    end?: () => unknown
  }
}
export default SidebarPerson
