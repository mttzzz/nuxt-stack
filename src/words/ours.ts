/** The languages the package speaks. */
const OURS = ['ru', 'en', 'es'] as const
export type Ours = (typeof OURS)[number]

/** Whose words are said to a person with this language, and the tag that goes with them. A language we do not have is English. */
export function ourWords(language: string): { words: Ours; tag: string } {
  /* A database or a system may keep it as `es_MX`. */
  const tag = language.replaceAll('_', '-')
  const words = OURS.find((one) => one === tag.split('-')[0]?.toLowerCase())
  return words === undefined ? { words: 'en', tag: 'en-US' } : { words, tag }
}
