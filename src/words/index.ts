/* THE LANGUAGE OF A PORTAL WITHOUT `@nuxtjs/i18n`: Russian. In a build of a portal with the module ./setup.ts puts its languages in place of
   this file and of `<part>/index.ts` next to it. These are ordinary files, not virtual modules: `bun test` of a project loads them as they are. */

/** The portal has `@nuxtjs/i18n`: a text is ours by its code, not by its letters. */
export const HAS_LANGUAGES = false as boolean

/** The language of what has no page of its own: a letter, a job. */
export const language = 'ru'

/** A text of the package that was taken earlier, or came from the server, in the present language. Any other text stays as it is. */
export const nowSaid = <Text extends string | undefined>(text: Text): Text => text

/** Our words for a refusal with this `data.code`. */
export const refusalOf = (_code: unknown, _details: unknown): string | undefined => undefined
