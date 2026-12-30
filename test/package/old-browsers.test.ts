import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

import { type Node, parseSync } from 'oxc-parser'

import manifest from '../../package.json' with { type: 'json' }
import { BROWSER } from '../types/browser-subpaths.ts'

/* A tab may run on iOS 16.4 (`oldBrowser` in `src/words`), and no engine of the tests is so old: what it has not is found in the sources. What
   a bundler changes is syntax alone, a missing function stays missing. */

const REPO = join(import.meta.dir, '../..')
/* What came with iOS 17 and later, and the types either do not know of or have in the DOM: `object.method`, or a method of anything. */
const YOUNGER = new Set([
  'AbortSignal.any',
  'Error.isError',
  'Iterator.from',
  'Map.groupBy',
  'Object.groupBy',
  'Promise.try',
  'Promise.withResolvers',
  'RegExp.escape',
  'URL.canParse',
  'URL.parse',
])
/* Helpers of iterators, iOS 18.4: an array has methods of the same names. */
const HELPERS = new Set([
  'drop',
  'every',
  'filter',
  'find',
  'flatMap',
  'forEach',
  'map',
  'reduce',
  'some',
  'take',
  'toArray',
])
const ITERATORS = new Set(['entries', 'keys', 'matchAll', 'values'])

const scriptOf = (file: string, text: string): string =>
  file.endsWith('.vue')
    ? Array.from(text.matchAll(/<script[^>]*>(?<code>.*?)<\/script>/gsu), ({ groups }) => groups!.code).join('\n')
    : text

const parsed = (file: string, code: string) => parseSync(file.replace(/\.vue$/u, '.vue.ts'), code)

/** The files a browser gets: of the subpaths for it and of the plugins, with all they import. */
async function filesOfBrowser(starts: string[]): Promise<Map<string, string>> {
  const left = starts.map((file) => join(REPO, file))
  const found = new Map<string, string>()
  for (const file of left) {
    if (found.has(file) || !/\.(?:ts|vue)$/u.test(file)) continue
    const code = scriptOf(file, await Bun.file(file).text())
    found.set(file, code)
    const { module } = parsed(file, code)
    const paths = [
      ...module.staticImports.map(({ moduleRequest }) => moduleRequest.value),
      ...module.staticExports.flatMap(({ entries }) => entries.map(({ moduleRequest }) => moduleRequest?.value ?? '')),
      ...module.dynamicImports.map(({ moduleRequest }) => code.slice(moduleRequest.start + 1, moduleRequest.end - 1)),
    ]
    left.push(...paths.filter((path) => path.startsWith('.')).map((path) => join(dirname(file), path)))
  }
  return found
}

/** The names a browser of that age stumbles over. */
function youngerIn(node: unknown, found: string[] = [], methods: ReadonlySet<string> = new Set()): string[] {
  if (Array.isArray(node)) for (const each of node) youngerIn(each, found, methods)
  else if (typeof node === 'object' && node !== null) {
    const own = node as Node
    if (own.type === 'MemberExpression' && own.property.type === 'Identifier') {
      const { object, property } = own
      const isIterator =
        object.type === 'CallExpression' &&
        object.callee.type === 'MemberExpression' &&
        object.callee.property.type === 'Identifier' &&
        ITERATORS.has(object.callee.property.name) &&
        (object.callee.object.type !== 'Identifier' || !['Object', 'Array'].includes(object.callee.object.name))
      if (isIterator && HELPERS.has(property.name)) found.push(`iterator.${property.name}`)
      if (object.type === 'Identifier' && YOUNGER.has(`${object.name}.${property.name}`))
        found.push(`${object.name}.${property.name}`)
    }
    if (own.type === 'MemberExpression' && own.property.type === 'Identifier' && methods.has(own.property.name))
      found.push(own.property.name)
    if (own.type === 'Literal' && 'regex' in own && own.regex.flags.includes('v')) found.push('flag v')
    for (const each of Object.values(node)) youngerIn(each, found, methods)
  }
  return found
}

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true }))))

test('what a tab loads asks for nothing iOS 16.4 has not', async () => {
  const exported: Readonly<Record<string, string>> = manifest.exports
  const files = await filesOfBrowser([
    ...BROWSER.map((name) => exported[name]!),
    ...new Bun.Glob('src/**/*.client.ts').scanSync(REPO),
  ])
  expect(files.size).toBeGreaterThan(200)
  const byName = Array.from(files, ([file, code]) =>
    youngerIn(parsed(file, code).program).map((name) => `${relative(REPO, file)}: ${name}`),
  ).flat()

  /* By the types of its age: also what hides behind a variable. The rest of what is said comes from a check without a project around it. */
  const dir = await mkdtemp(join(tmpdir(), 'old-browser-'))
  dirs.push(dir)
  await Bun.write(join(dir, 'virtual.d.ts'), `declare module '#*'\n`)
  async function check(lib: string): Promise<string[]> {
    const config = join(dir, `${lib}.json`)
    await Bun.write(
      config,
      JSON.stringify({
        extends: join(REPO, 'tsconfig.json'),
        compilerOptions: { lib: [lib, 'DOM', 'DOM.Iterable'], types: [] },
        include: [],
        files: [join(dir, 'virtual.d.ts'), ...Array.from(files.keys()).filter((file) => file.endsWith('.ts'))],
      }),
    )
    const child = Bun.spawn(['bun', 'check', '-p', config], { cwd: REPO, stdout: 'pipe', stderr: 'pipe' })
    const said = `${await Bun.readableStreamToText(child.stdout)}${await Bun.readableStreamToText(child.stderr)}`
    expect(said).toMatch(/(?:checked|no type errors in) \d{3}/iu)
    return said.split('\n').filter((line) => line.includes('error TS'))
  }
  const known = new Set(await check('ESNext'))
  const byType = (await check('ES2023')).filter((line) => !known.has(line))
  expect([...byName, ...byType]).toEqual([])
})

/* An application that does not start in an old Chrome has to be heard of. */
test('the reporter of errors asks for nothing Chrome 109 has not, the last one on Windows 7', async () => {
  const files = await filesOfBrowser(['src/sentry/runtime/plugin.client.ts'])
  expect(files.size).toBeGreaterThan(8)
  const methods = new Set(['toReversed', 'toSorted', 'toSpliced', 'with', 'isWellFormed', 'toWellFormed'])
  const found = Array.from(files, ([file, code]) =>
    youngerIn(parsed(file, code).program, [], methods).map((name) => `${relative(REPO, file)}: ${name}`),
  )
  expect(found.flat()).toEqual([])
})
