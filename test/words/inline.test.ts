import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { Glob } from 'bun'
import { type Component, createSSRApp } from 'vue'
import * as compiler from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'

import { compileSfc } from '../../src/test/component/sfc.ts'
import { inlineWords } from '../../src/words/inline.ts'

/* A build without languages writes the words into the code, and dev and tests do not. What a person sees must not depend on it: the same source is
   run both ways and compared. */

const SRC = join(import.meta.dir, '../../src')
let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(import.meta.dir, 'inline-'))
  await mkdir(join(dir, 'words/probe'), { recursive: true })
  await mkdir(join(dir, 'words/other'), { recursive: true })
  await Bun.write(
    join(dir, 'words/probe/ru.ts'),
    `export default {
  language: 'ru',
  plain: 'Готово',
  quotes: 'Он сказал "да", it\\'s \\\\ so \\\`x\\\`',
  markup: '<b>x</b> &amp; {{ y }} }}',
  spaced: '  два  пробела\\nи строка ',
  menu: { open: 'Открыть', 'to-close': 'Закрыть "всё"', deep: { er: 'Глубже' } },
  counted: { one: (n: number) => (n === 1 ? 'штука' : 'штук') },
  left: (minutes: number) => \`Ещё \${minutes} мин, «\${minutes}»\`,
  quoted: (name: string) => \`Файл "\${name}"\`,
  braces: (name: string) => \`{\${name}}\`,
  range: (from: number, to: number) => \`\${from}–\${to}\`,
}
`,
  )
  await Bun.write(join(dir, 'words/other/ru.ts'), "export default { denied: 'Нельзя' }\n")
  for (const part of ['probe', 'other'])
    await Bun.write(join(dir, `words/${part}/index.ts`), "export { default as say } from './ru.ts'\n")
})
afterAll(() => rm(dir, { recursive: true, force: true }))

const IMPORT = "import { say } from '../words/probe/index.ts'\n"

let count = 0
/** The default export of a source, as it is and as a build has it. */
async function bothWays(source: string, kind: 'ts' | 'vue'): Promise<[unknown, unknown]> {
  const load = async (code: string): Promise<unknown> => {
    const file = join(dir, `code/${String((count += 1))}.ts`)
    await Bun.write(file, kind === 'ts' ? code : compileSfc(compiler, file, code))
    const { default: loaded }: { default: unknown } = await import(file)
    return loaded
  }
  const inlined = await inlineWords(source, join(dir, 'words'))
  return [await load(source), await load(inlined)]
}

describe('a script means the same', () => {
  test.each([
    'say.plain',
    'say.plain.length',
    'say.quotes',
    'say.markup + say.spaced',
    'say.missing',
    'say.menu.open',
    'say.menu',
    '(() => say.menu)()',
    "say.menu['to-close']",
    "((key: 'open') => say.menu[key])('open')",
    '(({ plain }) => plain)(say)',
    'Object.keys(say)',
    'say.counted.one(2)',
    '((n: number) => say.left(n))(3)',
    'say.left(\n  3,\n)',
    '[1, 2].map(say.left)',
    "say.quoted('a')",
    "say.braces('a')",
    'say.range(1, 2)',
    '`${say.plain}: ${say.left(Math.max(1, 2))}`',
    'typeof say.left',
    'nowSaid(undefined ?? say.plain).length',
    'denied.denied + say.plain',
  ])('%s', async (expression) => {
    const source = `${IMPORT}import { say as denied } from '../words/other/index.ts'
import { nowSaid } from '${join(SRC, 'words/index.ts')}'
export default [${expression}, nowSaid(denied.denied)]
`
    const [read, written] = await bothWays(source, 'ts')
    expect(written).toEqual(read)
  })
})

test('a template shows the same', async () => {
  const words = ['plain', 'quotes', 'markup', 'spaced', 'menu.open', 'menu', 'missing']
  const calls = ['left(2)', "quoted('a')", "braces('a')", 'counted.one(1)', "menu['to-close']"]
  const source = `<script setup lang="ts">
import { h } from 'vue'
${IMPORT}
const Show = ({ words }: { words: unknown }) => h('i', JSON.stringify(words))
const { plain } = say
</script>

<template>
${[...words, ...calls]
  .map(
    (word) =>
      `  <p :title="String(say.${word})">{{ say.${word} }}</p>\n  <a>{{ say.${word} }}</a>.<Show :words="say.${word}" />`,
  )
  .join('\n')}
  <b :title="say.plain" :aria-label="plain">{{ plain ? say.plain : say.menu.open }}</b>
</template>
`
  const pages = (await bothWays(source, 'vue')).map((page) => renderToString(createSSRApp(page as Component)))
  const [read, written] = await Promise.all(pages)
  expect(read).toContain('Он сказал')
  expect(written).toBe(read)
})

describe('the code of the package', () => {
  /* Of what runs on a server nobody downloads a byte. */
  const SERVER =
    /^(?:better-auth|lists|live|mail|operations|realtime|server|words)\/|^uploads\/index\.ts$|\/server(?:\/|\.ts$)/u

  test('a page carries no dictionary: each word is in the place where it is read', async () => {
    const left: string[] = []
    let seen = 0
    for (const file of new Glob('**/*.{ts,vue}').scanSync(SRC)) {
      const code = await Bun.file(join(SRC, file)).text()
      if (SERVER.test(file) || !/words\/[\w-]+\/index\.ts'/u.test(code)) continue
      seen += 1
      const inlined = await inlineWords(code, join(SRC, 'words'))
      for (const [found] of inlined.matchAll(/\bsay\.\w+/gu)) left.push(`${file}: ${found}`)
    }
    /* By a name known only at run time; the part has nothing but these words. */
    expect(left).toEqual(['uploads/rules.ts: say.refusals'])
    expect(seen).toBeGreaterThan(18)
  })

  /* The tab knows a text of the server by its letters: two words that sound alike in one language must not differ in another. */
  test('a text that may come from a server has one translation', async () => {
    const SCREEN = new Set(['deploy-guard', 'mail', 'query', 'screens', 'sidebar', 'tables'])
    const textsOf = (word: unknown, path: string): [path: string, text: string][] =>
      typeof word === 'string'
        ? [[path, word]]
        : typeof word === 'object' && word !== null
          ? Object.entries(word).flatMap(([key, own]) => textsOf(own, `${path}.${key}`))
          : []
    const folders = (await readdir(join(SRC, 'words'), { withFileTypes: true })).filter((entry) => entry.isDirectory())
    const parts = folders.map(({ name }) => name).filter((name) => !SCREEN.has(name))
    expect(parts).toContain('errors')
    const languages = await Promise.all(
      ['ru', 'en', 'es'].map(async (language) => {
        const words = parts.map(async (part): Promise<[string, string][]> => {
          const { default: own }: { default: unknown } = await import(join(SRC, `words/${part}/${language}.ts`))
          return textsOf(own, part)
        })
        return new Map((await Promise.all(words)).flat().filter(([path]) => !path.endsWith('.language')))
      }),
    )
    for (const texts of languages) {
      for (const [text, same] of Map.groupBy(texts, ([, own]) => own)) {
        for (const other of languages) {
          const said = new Set(same.map(([path]) => other.get(path)))
          expect(`${text}: ${String(said.size)}`).toBe(`${text}: 1`)
        }
      }
    }
  })
})
