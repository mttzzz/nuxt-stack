import { join } from 'node:path'

/* A PORTAL WITHOUT LANGUAGES gets the very code it would have if the Russian texts were still written in it, to the byte: a file that lies in
   caches for a year is not renamed, and nobody pays for languages they do not have. What is not recognised here is read at run time. */

const IMPORT = /^import \{ (?<names>[\w, ]+) \} from '(?:\.\.\/)+words\/(?:(?<part>[\w-]+)\/)?index\.ts'\n/gmu
/* What stands in the brackets of a call, with one more pair inside. */
const GIVEN = String.raw`\((?<given>(?:[^()]|\([^()]*\))*)\)`
const RENEWED = new RegExp(String.raw`\bnowSaid${GIVEN}`, 'gu')
const BOUND = / :(?<name>[\w-]+)="say\.(?<path>[\w.]+)"/gu
/* Before a full stop the formatter breaks the closing tag after it: a text it leaves whole. */
const DRAWN = /\{\{ say\.(?<path>[\w.]+) \}\}(?:(?<end><\/\w+)\n\s*(?=>))?/gu
const SAID = new RegExp(String.raw`\bsay\.(?<path>\w+(?:\.\w+)*)(?:${GIVEN})?`, 'gu')
/* A word that only puts its value into a sentence. One that counts or chooses is left to run. */
const PLAIN = /^\(?\w+\)?\s*=>\s*`(?:[^`$]|\$\{\w+\})*`$/u
const FLAG = /\bHAS_LANGUAGES\b(?!.* from )/gu
const VALUE = '\u0000'

const quoted = (text: string): string =>
  `'${text.replaceAll(/['\\]/gu, String.raw`\$&`).replaceAll('\n', String.raw`\n`)}'`

function literal(word: unknown): string | undefined {
  if (typeof word === 'string') return quoted(word)
  if (typeof word !== 'object' || word === null) return undefined
  const entries = Object.entries(word).map(([key, own]): string | undefined => {
    const value = literal(own)
    return value && `${key}: ${value}`
  })
  return entries.includes(undefined) ? undefined : `{ ${entries.join(', ')} }`
}

function sentence(word: unknown, value: string): string | undefined {
  if (typeof word !== 'function' || !PLAIN.test(String(word))) return undefined
  const text = String(Reflect.apply(word, undefined, [VALUE])).replaceAll(/[`\\]|\$(?=\{)/gu, String.raw`\$&`)
  return `\`${text.replaceAll(VALUE, () => `\${${value}}`)}\``
}

/** `folder`: where the words are. */
export async function inlineWords(code: string, folder: string): Promise<string> {
  const imports = [...code.matchAll(IMPORT)]
  if (imports.length === 0) return code
  const part = imports.map(({ groups }) => groups?.part).find((name) => name !== undefined)
  const { default: words }: { default: unknown } = part ? await import(join(folder, part, 'ru.ts')) : { default: {} }
  const wordAt = (path = ''): unknown =>
    path.split('.').reduce<unknown>((own, key) => Reflect.get(Object(own), key), words)
  const textAt = (path: string): string => String(wordAt(path))

  let inlined = code
    .replaceAll(FLAG, 'false')
    .replaceAll(RENEWED, '$<given>')
    .replaceAll(BOUND, (_, name: string, path: string) => ` ${name}="${textAt(path)}"`)
    .replaceAll(DRAWN, (_, path: string, end = '') => `${textAt(path)}${end}`)
    .replaceAll(
      SAID,
      (whole, path: string, given?: string) =>
        (given === undefined ? literal(wordAt(path)) : sentence(wordAt(path), given)) ?? whole,
    )
  for (const [line, names = ''] of imports) {
    const rest = inlined.replace(line, '')
    if (!names.split(', ').some((name) => new RegExp(String.raw`\b${name}(?:\.\w|\()`, 'u').test(rest))) inlined = rest
  }
  return inlined
}
