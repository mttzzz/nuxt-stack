/* THE WORDS OF A PORTAL WITH `@nuxtjs/i18n`. ./setup.ts puts this in place of the Russian files: the language is the module's, and each reading of a
   word looks at it anew, so what is drawn follows a switch. */

import { tryUseNuxtApp } from 'nuxt/app'
import { type Ref, toValue } from 'vue'

type Word = string | ((...values: never[]) => string)
interface Words {
  [key: string]: Word | Words
}

/* What is needed of the module: its types exist only in a project that has it. */
interface I18n {
  locale: string | Ref<string>
  te: (key: string) => boolean
  t: (key: string, values?: unknown[]) => string
}

const present = (): I18n | undefined => {
  const app = tryUseNuxtApp()
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as the module provides it */
  return app === null ? undefined : (Reflect.get(app, '$i18n') as I18n | undefined)
}

/* A text in any of the languages, and how to say it now. */
const texts = new Map<string, () => unknown>()
const refusals = new Map<string, () => unknown>()

/** `words`: by the code of the portal's language. `first`: the portal's default one, for what is said before the app or outside of it. */
function sayIn(name: string, words: Readonly<Record<string, Words>>, first: string): Words {
  const say: Words = {}
  for (const [key, word] of Object.entries(words[first]!)) {
    const path = `${name}.${key}`
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the files of a part have one shape: `satisfies typeof ru` */
    const each = Object.fromEntries(Object.entries(words).map(([code, own]) => [code, own[key]])) as Record<
      string,
      never
    >
    if (typeof word === 'object') {
      say[key] = sayIn(path, each, first)
      continue
    }
    const known = <Said>(said: Said): Said => {
      if (typeof said === 'string' && !texts.has(said)) texts.set(said, get)
      return said
    }
    function get(): Word {
      const i18n = present()
      if (i18n === undefined) return each[first]!
      /* The project's own word for it. */
      if (i18n.te(path)) return typeof word === 'string' ? known(i18n.t(path)) : (...values) => i18n.t(path, values)
      return each[toValue(i18n.locale)] ?? each[first]!
    }
    for (const text of Object.values<unknown>(each)) known(text)
    Object.defineProperty(say, key, { enumerable: true, get })
  }
  return say
}

export function spoken(part: string, words: Readonly<Record<string, Words>>, first: string): Words {
  const say = sayIn(`stack.${part}`, words, first)
  const { refusals: own } = say
  if (typeof own === 'object') for (const code of Object.keys(own)) refusals.set(code, () => own[code])
  return say
}

export function nowSaid<Text extends string | undefined>(text: Text): Text {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a text is found only by a text */
  return text === undefined ? text : ((texts.get(text)?.() ?? text) as Text)
}

export function refusalOf(code: unknown, details: unknown = {}): string | undefined {
  const word = refusals.get(String(code))?.()
  if (typeof word === 'function') return String(Reflect.apply(word, undefined, [details]))
  return typeof word === 'string' ? word : undefined
}
