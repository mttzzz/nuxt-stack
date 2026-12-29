/* THE SCREENS BEFORE THE APP STARTS. There is no Vue and no module yet: a script in the page chooses by the cookie of the module, else it is the
   portal's default language. With one language nothing is chosen: the words are written into the markup. */

import type { Languages } from '../../words/languages.ts'
import type { Ours } from '../../words/ours.ts'
import en from '../../words/screens/en.ts'
import es from '../../words/screens/es.ts'
import ru from '../../words/screens/ru.ts'
import { toInlineLiteral } from './helpers.ts'

type Screens = typeof ru
type Screen = keyof Screens

const WORDS: Readonly<Record<Ours, Screens>> = { ru, en, es }

export interface ScreenWords<Name extends Screen> {
  /** In the portal's default language. */
  own: Screens[Name]
  /** What the script starts with; empty when there is nothing to choose. */
  choice: string
  /** A word as an expression of the script. */
  say: { readonly [Key in keyof Screens[Name]]: string }
}

export function screenWords<Name extends Screen>(name: Name, languages: Languages | undefined): ScreenWords<Name> {
  const own = WORDS[languages?.each[languages.first]?.words ?? 'ru'][name]
  const said = Object.entries(languages?.each ?? {}).map(([code, { words }]) => [code, WORDS[words][name]] as const)
  const detection = new Set(said.map(([, words]) => words)).size > 1 ? languages?.detection : undefined
  const say = Object.fromEntries(
    Object.entries(own).map(([key, text]) => [key, detection ? `SAY.${key}` : toInlineLiteral(text)]),
  )
  return {
    own,
    choice: detection
      ? `
  var SAY = ${toInlineLiteral(Object.fromEntries(said))};
  SAY = SAY[(document.cookie.match(/(?:^|; )${detection.cookie}=([^;]*)/) || [])[1]] || SAY[${toInlineLiteral(languages!.first)}];
`
      : '',
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same keys */
    say: say as ScreenWords<Name>['say'],
  }
}
