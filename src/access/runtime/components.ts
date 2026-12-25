import { defineComponent } from 'vue'

import { can } from '../client/can.ts'
import type { Ability, PlainAbilityKey } from '../index.ts'

/* `<Can :ability="viewUsers">…</Can>` and `<Cannot>`: content only for those who have the permission, and only for those who don't. */

interface Props {
  ability: Ability | PlainAbilityKey
}

export const Can = defineComponent(
  (props: Props, { slots }) =>
    () =>
      can(props.ability) ? slots.default?.() : undefined,
  { name: 'Can', props: ['ability'] },
)

export const Cannot = defineComponent(
  (props: Props, { slots }) =>
    () =>
      can(props.ability) ? undefined : slots.default?.(),
  { name: 'Cannot', props: ['ability'] },
)
