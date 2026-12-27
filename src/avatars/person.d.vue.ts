/* Declaration of `person.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AvatarProps } from '@nuxt/ui'
import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const PersonAvatar: new () => {
  $props: {
    name: string
    /** What the project keeps of the person: an address of `/avatars`, or of any other picture. */
    image?: string | null | undefined
    /** A size of Nuxt UI, or a side in px. A theme that makes a named size bigger than 48 px takes a number instead. */
    size?: '3xs' | '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | number | undefined
    /** What a screen reader says for a picture that stands alone. Without it the picture is silent: the name stands beside it. */
    alt?: string | undefined
    /** As of `UAvatar`. */
    chip?: AvatarProps['chip'] | undefined
  } & VNodeProps &
    AllowedComponentProps &
    ComponentCustomProps
}
export default PersonAvatar
