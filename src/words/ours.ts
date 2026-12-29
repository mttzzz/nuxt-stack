/** The languages the package speaks. */
const OURS = ['ru', 'en', 'es'] as const
export type Ours = (typeof OURS)[number]

/** Whose words are said to a person with this language, and the tag that goes with them. A language we do not have is English. */
export function ourWords(tag: string): { words: Ours; tag: string } {
  const words = OURS.find((one) => one === tag.split('-')[0]?.toLowerCase())
  return words === undefined ? { words: 'en', tag: 'en-US' } : { words, tag }
}
