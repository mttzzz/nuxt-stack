/* THE LANGUAGES OF A PORTAL as `@nuxtjs/i18n` has settled them, for what the build itself writes. */

import { hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isFields } from '../errors/fields.ts'
import { type Ours, ourWords } from './ours.ts'

export interface Languages {
  /** By the portal's code: its own tag, whose words are said in it and the tag these go with. */
  each: Readonly<Record<string, { language: string; words: Ours; tag: string }>>
  /** The code of the default one. */
  first: string
  /** How the module finds the language of a person; `undefined`: it does not look for one. `cookie` is read even where it is never written. */
  detection: { cookie: string; fallback: string | undefined } | undefined
}

export const hasLanguages = (nuxt: Nuxt): boolean => hasNuxtModule('@nuxtjs/i18n', nuxt)

/** `undefined`: a portal without the module. Not before the templates are written: the module settles its options after all others have run. */
export function languagesOf(nuxt: Nuxt): Languages | undefined {
  if (!hasLanguages(nuxt)) return undefined
  const { i18n } = nuxt.options.runtimeConfig.public
  const { locales, defaultLocale, detectBrowserLanguage: detect } = isFields(i18n) ? i18n : {}
  const listed = (Array.isArray(locales) ? locales : []).map((locale: unknown): [string, string] => {
    const { code, language = code } = isFields(locale) ? locale : { code: locale }
    return [String(code), String(language)]
  })
  const first = typeof defaultLocale === 'string' && defaultLocale !== '' ? defaultLocale : listed[0]?.[0]
  if (first === undefined) throw new Error('[nuxt-stack] @nuxtjs/i18n: no languages in `i18n.locales`')
  const { cookieKey, fallbackLocale } = isFields(detect) ? detect : {}
  return {
    each: Object.fromEntries(listed.map(([code, language]) => [code, { language, ...ourWords(language) }])),
    first,
    detection: isFields(detect)
      ? {
          cookie: typeof cookieKey === 'string' ? cookieKey : 'i18n_redirected',
          fallback: listed.map(([code]) => code).find((code) => code === fallbackLocale),
        }
      : undefined,
  }
}
