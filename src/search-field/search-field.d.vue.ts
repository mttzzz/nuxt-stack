/* Declaration of `search-field.vue`: a project's type check does not parse foreign `.vue` files. */

import type { InputProps } from '@nuxt/ui'
import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

/** What is not named here goes to `UInput` as it is: `size`, `variant`, `color`, `class`, `maxlength`, `@keydown`. */
export interface SearchFieldProps extends Omit<
  InputProps<string>,
  'as' | 'avatar' | 'defaultValue' | 'leading' | 'leadingIcon' | 'trailing' | 'trailingIcon'
> {
  modelValue?: string
  'onUpdate:modelValue'?: (text: string) => void
  /** `v-model.lazy`: the text is sent by Enter or by leaving the field, and until then no answer of the server erases it. The cross and Escape send at once. */
  modelModifiers?: { lazy?: true }
  /** What can be searched for: «Имя или телефон». The field is never squeezed below it, and a screen reader calls the field so. */
  placeholder?: string
  /** The answer is on its way. Seen only while something is searched for: the first read of a page is not a search. */
  loading?: boolean
  /** Takes the focus on opening, where there are keys: a finger's screen would raise the keyboard over what was opened. */
  autofocus?: boolean
  /** `false`: the key `/` does not bring here. For a page that gives the key to something else. */
  slash?: boolean
}

declare const SearchField: new () => {
  $props: SearchFieldProps & VNodeProps & AllowedComponentProps & ComponentCustomProps
  /** As of `UInput`. */
  inputRef: HTMLInputElement | null
}
export default SearchField
