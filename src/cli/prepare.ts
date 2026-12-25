/* `nuxt prepare` ONLY WHEN IT IS NEEDED. It takes up to half of `typecheck`, while editing a template or a function body does not change `.nuxt`.
   The fingerprint of the inputs is kept in `.nuxt` itself: `dev`, `build` and `prepare` clean the directory along with it, and the next run
   prepares again. When in doubt, we prepare: an extra run costs seconds, while a skipped one would show a nonexistent error and hide a real one. */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, globSync, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { findCalls, readSource, readVueSource, specifiersOf } from '../test/guards/source.ts'
import { filesOf, PACKAGE_SOURCES } from '../test/stack/build.ts'

const MARK = '.nuxt/nuxt-stack.prepared'
/* Nuxt looks for nothing here, nor in the root `*.md`. Everything else, including the unfamiliar,
   is its input: a module may read anything. */
const FOREIGN = new Set(['deploy', 'dist', 'docs', 'drizzle', 'lanes', 'node_modules', 'scripts', 'services', 'test'])
const PAGE_MACRO = /\bdefine(?:PageMeta|RouteRules)\s*\(/gu

/** Server code from which Nuxt uses only the file names. It does see the `server/utils` exports: they are in `#imports`. */
const isServerBody = (path: string): boolean => path.startsWith('server/') && !path.startsWith('server/utils/')

/** What in the file itself matters for `.nuxt`; the rest of the file affects only the file itself. */
function relevantText(path: string, file: string): string | Buffer {
  if (isServerBody(path)) return ''
  if (!path.endsWith('.vue')) return readFileSync(file)
  const text = readFileSync(file, 'utf8')
  /* `search`, not `test`: with `test`, an expression with `g` remembers where it stopped. */
  if (text.search(PAGE_MACRO) === -1) return ''
  return findCalls(readVueSource(text), PAGE_MACRO)
    .flatMap(({ args }) => args)
    .join()
}

/** `nuxt.config`, own modules and everything they import from the project: file → code without comments. */
function configSources(root: string): Map<string, string> {
  const sources = new Map<string, string>()
  const visit = (file: string): void => {
    if (sources.has(file) || file.includes('/node_modules/')) return
    const source = readSource(readFileSync(file, 'utf8'))
    sources.set(file, source.code)
    for (const specifier of specifiersOf(source)) {
      if (specifier.startsWith('.')) visit(Bun.resolveSync(specifier, dirname(file)))
    }
  }
  for (const file of globSync(['nuxt.config.*', 'modules/**/*.{ts,mjs,js}'], { cwd: root })) visit(join(root, file))
  return sources
}

function fingerprint(root: string): string {
  const hash = createHash('sha256')
  const add = (name: string, value: string | Buffer): void => {
    hash.update(`${name}\0`).update(value).update('\0')
  }
  const isWatched = (name: string, isDirectory: boolean): boolean =>
    existsSync(join(root, name)) && !(isDirectory ? name.startsWith('.') || FOREIGN.has(name) : name.endsWith('.md'))
  const watched = readdirSync(root, { withFileTypes: true })
    .filter((entry) => isWatched(entry.name, entry.isDirectory()))
    .flatMap(({ name }) => filesOf(join(root, name)))
    /* A directory returns names in arbitrary order: git and the editor write a file anew, and it lands in a different position. */
    .toSorted()
  for (const file of watched) add(file, relevantText(relative(root, file), file))

  const config = configSources(root)
  for (const [file, code] of config) add(file, code)
  /* A `runtimeConfig` key without a value and with a value are different types. */
  const words = new Set(['NODE_ENV', ...Array.from(config.values()).flatMap((code) => code.match(/\w{2,}/gu) ?? [])])
  for (const [name, value = ''] of Object.entries(process.env)) if (words.has(name)) add(name, value)

  /* Installed packages, not promised ones: `bun.lock` arrives with the branch before they do. The directory of a reinstalled one is new. */
  for (const path of globSync('node_modules/{.bun/*,@*/*,*}', { cwd: root }).toSorted()) {
    add(path, String(lstatSync(join(root, path)).mtimeMs))
  }
  /* Before a release, the package itself is put into node_modules bypassing `bun.lock`. */
  for (const file of filesOf(PACKAGE_SOURCES)) add(file, readFileSync(file))
  return hash.digest('hex')
}

/** What Nuxt took from places where we don't track edits: a layer outside the project, a custom server auto-import directory. */
function overlooked(root: string): string | undefined {
  /* A layer made of settings alone leaves no paths in `.nuxt`. */
  if (Array.from(configSources(root).values()).some((code) => /\bextends\s*:/u.test(code))) return 'слой из extends'
  for (const file of filesOf(join(root, '.nuxt')).filter((name) => name.endsWith('.d.ts'))) {
    for (const { groups } of readFileSync(file, 'utf8').matchAll(/["'](?<path>\.\.?\/[^"'*\n]+)["']/gu)) {
      const path = relative(root, resolve(dirname(file), groups?.path ?? ''))
      const [top = ''] = path.split('/')
      if (path.includes('node_modules/')) continue
      if (top === '..' || FOREIGN.has(top) || (file.endsWith('imports.d.ts') && isServerBody(path))) return path
    }
  }
  return undefined
}

export function main(): void {
  const root = process.cwd()
  if (process.env.NUXT_STACK_PREPARED === root) {
    console.log('.nuxt готов: его подготовила nuxt-stack check')
    return
  }
  const mark = join(root, MARK)
  let inputs: string | undefined
  try {
    /* Before prepare: a file that appeared in the middle of it might well have gone unnoticed by prepare. */
    inputs = fingerprint(root)
  } catch {
    /* The config can't be parsed, or a file vanished mid-read: Nuxt itself will say what is wrong. */
  }
  if (inputs !== undefined && existsSync(mark) && readFileSync(mark, 'utf8') === inputs) {
    console.log('.nuxt актуален: nuxt prepare не нужен')
    return
  }
  rmSync(mark, { force: true })
  const { status } = spawnSync(process.execPath, ['--bun', 'nuxt', 'prepare'], { stdio: 'inherit' })
  if (status !== 0) throw new Error(`nuxt prepare упал с кодом ${status}`)
  if (inputs === undefined) return
  const unseen = overlooked(root)
  if (unseen === undefined) writeFileSync(mark, inputs)
  else console.log(`nuxt prepare будет идти каждый раз: ${unseen} — за правками там не следим`)
}
