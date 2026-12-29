import { join } from 'node:path'

/* A PORTAL WITHOUT LANGUAGES does not carry the whole dictionary of a part for the sake of the few words a page shows: in a build each of them is
   written where it is read. An expression gives way to an expression that means the same, so it fits wherever the first one stood. What is not
   surely the same stays as it is and is read from the import. */

const IMPORT = /^import \{ say \} from '(?:\.\.\/)+words\/(?<part>[\w-]+)\/index\.ts'\n/mu
const READ = /(?<![\w$.'`])say\.(?<path>\w+(?:\.\w+)*)/gu
/* Text of a template and nothing more: no tag, entity or space that Vue would take for its own. */
const DRAWN = /\{\{ say\.(?<path>\w+(?:\.\w+)*) \}\}/gu
const PLAIN_TEXT = /^(?! )(?:(?! {2})[^<&{}\n\t])+(?<! )$/u
/* A word that only puts its one value into a sentence: it needs nothing of the file it stands in. */
const SENTENCE = /^\(?(?<value>\w+)\)?\s*=>\s*`(?:[^`$\\]|\\u[\da-f]{4}|\\x[\da-f]{2}|\$\{\k<value>\})*`$/iu

/* Good in a script and between the quotes of an attribute alike. */
const quoted = (text: string): string =>
  `'${text.replaceAll(/["'\\\n]/gu, (sign) => String.raw`\u${sign.codePointAt(0)!.toString(16).padStart(4, '0')}`)}'`

function expressionOf(word: unknown): string | undefined {
  if (typeof word === 'string') return quoted(word)
  if (typeof word === 'function') {
    const source = String(word)
    return SENTENCE.test(source) && !source.includes('"') ? `(${source})` : undefined
  }
  if (typeof word !== 'object' || word === null) return undefined
  const entries = Object.entries(word).map(([key, own]) => [quoted(key), expressionOf(own)] as const)
  if (entries.some(([, own]) => own === undefined)) return undefined
  return `({ ${entries.map((entry) => entry.join(': ')).join(', ')} })`
}

/** `folder`: where the words are. */
export async function inlineWords(code: string, folder: string): Promise<string> {
  const [line, part] = IMPORT.exec(code) ?? []
  if (line === undefined || part === undefined) return code
  const { default: words }: { default: unknown } = await import(join(folder, part, 'ru.ts'))
  const wordAt = (path: string): unknown =>
    path
      .split('.')
      .reduce<unknown>(
        (own, key) => (Object.hasOwn(Object(own), key) ? Reflect.get(Object(own), key) : undefined),
        words,
      )

  const inlined = code
    .replaceAll(DRAWN, (whole, path: string) => {
      const word = wordAt(path)
      return typeof word === 'string' && PLAIN_TEXT.test(word) ? word : whole
    })
    .replaceAll(READ, (whole, path: string) => {
      const expression = expressionOf(wordAt(path))
      /* Two brackets would end the text of a template. */
      return expression === undefined || expression.includes('}}') ? whole : expression
    })
  const rest = inlined.replace(line, '')
  return /\bsay\b/u.test(rest) ? inlined : rest
}
