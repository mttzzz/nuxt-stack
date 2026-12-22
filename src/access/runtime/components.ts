import { defineComponent } from 'vue'

import { can } from '../client/can.ts'
import type { Ability, PlainAbilityKey } from '../index.ts'

/* `<Can :ability="viewUsers">…</Can>` и `<Cannot>`: содержимое — только тем, у кого право есть, и только тем, у кого его нет. */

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
