/** The languages the package speaks. */
const OURS = ['ru', 'en', 'es'] as const
export type Ours = (typeof OURS)[number]

/** Whose words are said to a person with this language: English, if we do not have it. `tag`: how days and numbers are written, always in their own
 *  language. */
export function ourWords(language: string): { words: Ours; tag: string } {
  try {
    /* A database or a system may keep it as `es_MX`. */
    const [tag = 'en'] = Intl.getCanonicalLocales(language.replaceAll('_', '-'))
    return { words: OURS.find((one) => one === tag.split('-')[0]) ?? 'en', tag }
  } catch {
    return { words: 'en', tag: 'en-US' }
  }
}
