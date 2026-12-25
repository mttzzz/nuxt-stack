/* Declaration of `form.vue`: the project's type check does not parse external `.vue` files. The props are
   written there too, since the Vue runtime builds them from those; test/sign-in/form-types.test.ts verifies
   that the two definitions match. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

import type { AuthAnswer, AuthFailure, AuthFetchOptions, SignInStep } from './index.ts'

export interface SignInFormProps {
  /** The name as a large shimmering title; the `logo` slot replaces it. */
  title?: string
  /** Colors of the title's edges; by default, shades of the primary color. */
  gradient?: readonly [string, string] | undefined
  /** Banner above the form: why the person is here. */
  notice?: { text: string; color?: 'info' | 'warning'; icon?: string } | undefined
  /** The line above the address field. */
  hint?: string
  placeholder?: string
  /** Where the code was sent. */
  sentText?: (email: string) => string
  /** The line under the code form; empty means no line: the code does not come by email. */
  codeHint?: string
  /** Addresses for signing in without a code in dev: the buttons lead to `/api/dev-login?email=…`. They do not get into the prod build. */
  devLogins?: readonly string[]
  /** Request a code: `send` of `useOtpSignIn`. */
  send: (email: string, options: AuthFetchOptions) => PromiseLike<AuthAnswer>
  verify: (email: string, code: string, options: AuthFetchOptions) => PromiseLike<AuthAnswer>
  /** Custom wording for a refusal; `undefined` means the package's wording. */
  describe?: ((failure: AuthFailure, step: SignInStep) => string | undefined) | undefined
  /** Leave the page in a custom way. Without it: return via `?redirect=`, which also fires on sign-in in a neighboring tab. */
  leave?: (() => unknown) | undefined
}

declare const SignInForm: new () => {
  $props: SignInFormProps & VNodeProps & AllowedComponentProps & ComponentCustomProps
  $slots: {
    /** Replaces the title. */
    logo?: () => unknown
    /** Page background instead of the highlight. */
    backdrop?: () => unknown
    /** Bottom of the page. */
    footer?: () => unknown
  }
}
export default SignInForm
