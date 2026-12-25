import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { type Directive, parseSync, type Statement } from 'oxc-parser'

import manifest from '../../package.json' with { type: 'json' }

/* `sideEffects` in package.json lets the project's bundler drop a file from which nothing was used. A file that
   acts at the top level and is missing from the list would disappear silently: for example, the Sentry startup on the server. */

const REPO = join(import.meta.dir, '../..')
const isListed = (file: string) => manifest.sideEffects.some((glob) => new Bun.Glob(glob).match(`./${file}`))

/** An action, not a declaration: an import for execution, a call, an assignment, a condition. */
function acts(node: Statement | Directive): boolean {
  if (node.type === 'ImportDeclaration') return node.specifiers.length === 0
  return (
    ['ExpressionStatement', 'IfStatement', 'TryStatement', 'BlockStatement'].includes(node.type) ||
    /^(?:For|While)/u.test(node.type)
  )
}

test('файлы, у которых есть дело при загрузке, названы в sideEffects', async () => {
  const files = [...new Bun.Glob('src/**/*.ts').scanSync(REPO)].filter((file) => !file.endsWith('.d.ts'))
  const acting = await Promise.all(
    files.map(async (file) => {
      const { program } = parseSync(file, await Bun.file(join(REPO, file)).text())
      return program.body.some(acts) ? file : undefined
    }),
  )
  const found = acting.filter((file) => file !== undefined).toSorted()

  expect(found).toContain('src/sentry/runtime/server/instrument.ts')
  expect(found.filter((file) => !isListed(file))).toEqual([
    /* Acts only when run as the entry file (`import.meta.main`). */
    'src/cli/publish-assets.ts',
    'src/cli/split-output.ts',
  ])
})

test('одна функция части не тянет за собой остальную', async () => {
  const { outputs } = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/entry.ts')], external: ['vue'] })
  const code = await outputs[0]!.text()
  expect(code).toContain('clearListCache')
  expect(code).not.toContain('visibilitychange')
  expect(code).not.toContain('URLSearchParams')
})
