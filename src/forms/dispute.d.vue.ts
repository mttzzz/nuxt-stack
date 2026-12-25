/* Declaration of `dispute.vue`: the project's type check does not parse `.vue` files from outside the project.
   test/forms/dispute-types.test.ts checks the prop names. */

import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

import type { EditForm } from './index.ts'

export interface EditDisputeProps<Fields extends object, Name extends keyof Fields & string> {
  /** What `useEditForm` returned. */
  form: Pick<EditForm<object, Fields>, 'state' | 'disputes' | 'take' | 'restore' | 'showsDispute'>
  /** The form field under which the line is shown. */
  name: Name
  /**
   * The other person's value in words: `true` — as is, a function — in its own words (a name instead of `id`, a date in Russian format); for
   * `useSelectSearch` that is `labelOf`. Without it, or while it returns `undefined`, the user sees the new value in the field itself after
   * clicking «Показать новый»: use this for long text and complex fields.
   */
  text?: true | ((value: Fields[Name]) => string | undefined) | undefined
}

declare const EditDispute: <Fields extends object, Name extends keyof Fields & string>(
  props: EditDisputeProps<Fields, Name> & VNodeProps & AllowedComponentProps & ComponentCustomProps,
) => VNode
export default EditDispute
