import type { Ref } from 'vue'

export interface I18n {
  locale: Ref<string>
  t: (key: string) => string
  setLocale: (code: string) => Promise<void>
}

/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the module gives it, a build without the module has none */
export const useI18nIfAny = (): I18n | undefined => Reflect.get(useNuxtApp(), '$i18n') as I18n | undefined
