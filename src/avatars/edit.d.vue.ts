/* Declaration of `edit.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const AvatarEdit: new () => {
  $props: {
    name: string
    /** What the project keeps of the person or the thing; the initials without it. */
    image?: string | null | undefined
    /** Whose picture, when not the signed-in person's own: a person's id, `salon:12`. */
    owner?: string | undefined
    /** The address of the saved picture; `null`: it was taken away. */
    onSaved?: ((image: string | null) => void) | undefined
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
}
export default AvatarEdit
