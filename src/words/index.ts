/* THE LANGUAGE OF A PORTAL WITHOUT `@nuxtjs/i18n`: Russian. In a build of a portal with the module ./setup.ts puts its languages in place of
   this file and of `<part>/index.ts` next to it. These are ordinary files, not virtual modules: `bun test` of a project loads them as they are. */

/** The portal has `@nuxtjs/i18n`: a text is ours by its code, not by its letters. */
export const HAS_LANGUAGES = false as boolean

/** The language of what has no page of its own: a letter, a job. */
export const language = 'ru'

/** A text of the package that was taken earlier, or came from the server, in the present language. Any other text stays as it is. */
export const nowSaid = <Text extends string | undefined>(text: Text): Text => text

/** A word of `refusals` and the values in it: what a refusal of the package says. */
export interface Said {
  word: string
  values?: Readonly<Record<string, unknown>>
}

/** A refusal as the server or the code has put it. */
export interface Refusal {
  code: unknown
  /** `Said`, if the package has refused. */
  said: unknown
  text: string
  /** `data.code` says that the text is written for a person. */
  isMarked: boolean
}

/** What to say about it to a person; `undefined`: nothing in it is meant for one. */
export const saidRefusal = (_refusal: Refusal): string | undefined => undefined

/** A text with values that will stay on the screen: after a switch of the language `nowSaid` says it anew. */
export const keptSaid = (say: () => string): string => say()
