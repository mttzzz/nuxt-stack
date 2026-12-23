/* Объявление `form.vue`: чужих `.vue` проверка типов проекта не разбирает. Пропсы записаны и там — рантайм Vue строит по ним; что записи
   совпадают, сверяет test/sign-in/form-types.test.ts. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

import type { AuthAnswer, AuthFailure, AuthFetchOptions, SignInStep } from './index.ts'

export interface SignInFormProps {
  /** Название крупной надписью с переливом; вместо неё — слот `logo`. */
  title?: string
  /** Цвета краёв надписи; по умолчанию — оттенки основного цвета. */
  gradient?: readonly [string, string] | undefined
  /** Плашка над формой: почему человек здесь. */
  notice?: { text: string; color?: 'info' | 'warning'; icon?: string } | undefined
  /** Строка над полем адреса. */
  hint?: string
  placeholder?: string
  /** Куда ушёл код. */
  sentText?: (email: string) => string
  /** Строка под формой кода; пустая — без неё: код приходит не письмом. */
  codeHint?: string
  /** Адреса для входа без кода в dev: кнопки ведут на `/api/dev-login?email=…`. В прод-сборку не попадают. */
  devLogins?: readonly string[]
  /** Запросить код: `send` у `useOtpSignIn`. */
  send: (email: string, options: AuthFetchOptions) => PromiseLike<AuthAnswer>
  verify: (email: string, code: string, options: AuthFetchOptions) => PromiseLike<AuthAnswer>
  /** Свои слова об отказе; `undefined` — слова пакета. */
  describe?: ((failure: AuthFailure, step: SignInStep) => string | undefined) | undefined
  /** Уйти со страницы по-своему. Без него — возврат по `?redirect=`, и он же срабатывает при входе в соседней вкладке. */
  leave?: (() => unknown) | undefined
}

declare const SignInForm: new () => {
  $props: SignInFormProps & VNodeProps & AllowedComponentProps & ComponentCustomProps
  $slots: {
    /** Вместо названия. */
    logo?: () => unknown
    /** Фон страницы вместо подсветки. */
    backdrop?: () => unknown
    /** Низ страницы. */
    footer?: () => unknown
  }
}
export default SignInForm
