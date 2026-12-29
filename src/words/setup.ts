/* WHOSE WORDS A BUILD CARRIES. The package's code reads them from ordinary files that speak Russian (./index.ts, `<part>/index.ts`). */

import { realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { addVitePlugin } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { inlineWords } from './inline.ts'
import { hasLanguages, type Languages, languagesOf } from './languages.ts'

/* A bundler names a file by its real path, whatever links lead to the package. */
const HERE = realpathSync(fileURLToPath(new URL('.', import.meta.url)))
const PACKAGE = dirname(HERE)

const list = (entries: readonly string[]): string => `{ ${entries.join(', ')} }`

/** The file `<part>/index.ts` of a portal with languages; without a part, `./index.ts`. In a page the words follow its language, a server says all in
 *  the default one: a tab that reads its answer says our words anew. */
export async function spokenFile(
  part: string | undefined,
  { each, first }: Languages,
  isPage: boolean,
): Promise<string> {
  const { words: own, tag } = each[first]!
  if (part === undefined) {
    return [
      'export const HAS_LANGUAGES = true',
      `export const language = ${JSON.stringify(tag)}`,
      isPage
        ? `export { keptSaid, nowSaid, saidRefusal } from './spoken.ts'`
        : 'export const nowSaid = (text) => text\nexport const saidRefusal = () => undefined\nexport const keptSaid = (say) => say()',
    ].join('\n')
  }
  if (!isPage) return `export { default as say } from './${own}.ts'`
  const { default: russian }: { default: object } = await import(join(HERE, part, 'ru.ts'))
  const files = [...new Set(Object.values(each).map(({ words }) => words))]
  const said = Object.entries(each).map(([code, { words, tag: language }]) =>
    [
      JSON.stringify(code),
      'language' in russian ? `{ ...${words}, language: ${JSON.stringify(language)} }` : words,
    ].join(': '),
  )
  return [
    `import { spoken } from '../spoken.ts'`,
    ...files.map((name) => `import ${name} from './${name}.ts'`),
    `export const say = spoken(${JSON.stringify(part)}, ${list(said)}, ${JSON.stringify(first)})`,
  ].join('\n')
}

/** Without `@nuxtjs/i18n` the Russian words are written into the code before anything compiles it. */
export function setupWords(nuxt: Nuxt): void {
  if (!hasLanguages(nuxt)) {
    addVitePlugin(
      {
        name: 'nuxt-stack:words',
        enforce: 'pre',
        async transform(code, id) {
          if (!id.startsWith(PACKAGE) || !/\.(?:ts|vue)$/u.test(id) || id.startsWith(HERE)) return null
          const inlined = await inlineWords(code, HERE)
          /* The lines stay where they were, all but the imports. */
          return inlined === code ? null : { code: inlined, map: null }
        },
      },
      { dev: false },
    )
    return
  }
  const plugin = (isPage: boolean) => ({
    name: 'nuxt-stack:words',
    enforce: 'pre' as const,
    load(id: string) {
      /* In dev a version stands after the name of a file of a dependency. */
      const file = id.replace(/\?.*$/u, '')
      if (basename(file) !== 'index.ts' || !file.startsWith(`${HERE}/`)) return null
      const folder = dirname(file)
      return spokenFile(folder === HERE ? undefined : basename(folder), languagesOf(nuxt)!, isPage)
    },
  })
  addVitePlugin(plugin(true))
  nuxt.hook('nitro:init', ({ options }) => {
    options.rollupConfig = { ...options.rollupConfig, plugins: [plugin(false), options.rollupConfig?.plugins] }
  })
}
