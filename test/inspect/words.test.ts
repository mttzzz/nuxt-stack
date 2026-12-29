import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { WORDS } from '../../src/test/inspect/words.ts'

/* The inspection judges a page by its words. What the package itself says about a failure must be such words in each of its languages, or every page
   that relies on it is called silent. */

const SRC = join(import.meta.dir, '../../src/words')
const SAID = {
  query: ['failed', 'partial', 'again', 'offline'],
  errors: ['kinds.network', 'kinds.timeout', 'kinds.unavailable', 'internal', 'unknownOutcome'],
  tables: ['failed', 'failedNext', 'listFailed', 'again'],
  uploads: ['refusals.FILE_FAILED'],
}
const EMPTY = { tables: ['nothingFound', 'noMatches'] }

describe.each(['ru', 'en', 'es'] as const)('%s', (language) => {
  const said = async (words: Readonly<Record<string, string[]>>): Promise<string[]> => {
    const texts = Object.entries(words).map(async ([part, paths]) => {
      const { default: own }: { default: unknown } = await import(join(SRC, `${part}/${language}.ts`))
      return paths.map((path) => {
        const word: unknown = path.split('.').reduce((found, key) => Reflect.get(Object(found), key), own)
        return String(typeof word === 'function' ? Reflect.apply(word, undefined, [{ name: 'a.png' }]) : word)
      })
    })
    return (await Promise.all(texts)).flat()
  }

  test('a failure is a failure and not an empty list', async () => {
    for (const text of await said(SAID)) {
      expect([text, WORDS[language].failure.test(text)]).toEqual([text, true])
      expect([text, WORDS[language].empty.test(text)]).toEqual([text, false])
    }
  })

  test('an empty list is not a failure', async () => {
    for (const text of (await said(EMPTY)).filter((own) => own !== 'Ничего не нашлось'))
      expect([text, WORDS[language].failure.test(text), WORDS[language].empty.test(text)]).toEqual([text, false, true])
  })
})
