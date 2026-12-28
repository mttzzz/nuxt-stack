/* Declaration of `board.vue`: the project's type check does not parse `.vue` files from outside the project. */

import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

import type { ProfileAccount, ProfileChatWords, ProfilePerson, ProfileSection } from './types.ts'

export interface ProfileBoardProps {
  person: ProfilePerson
  sections: readonly ProfileSection[]
  /** More than one: the sections `ofAccount` carry a switch. */
  accounts?: readonly ProfileAccount[] | undefined
  /** The chosen account, `v-model:account`; the first one without it. */
  account?: string | undefined
  'onUpdate:account'?: ((account: string | undefined) => void) | undefined
  /** The chat with the team of `/voice` stands beside the head: needs `stack.voice`. An object gives the tile words of the portal's own. */
  chat?: boolean | ProfileChatWords | undefined
  /** «Выйти»; absent on an «enter as» visit. */
  exit?: (() => unknown) | undefined
}

export interface ProfileBoardSlots {
  /** A row of kind `own`: `isTile` on a tile, `false` in the opened section. */
  [row: `row-${string}`]: (props: { isTile: boolean }) => unknown
}

declare const ProfileBoard: (
  props: ProfileBoardProps & VNodeProps & AllowedComponentProps & ComponentCustomProps,
  context?: { slots: ProfileBoardSlots; attrs: Record<string, unknown>; emit: () => void },
) => VNode & { __ctx?: { props: ProfileBoardProps; slots: ProfileBoardSlots } }
export default ProfileBoard
