import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { BUILD_KEY, execute, standBuildOf, terminate } from './processes.ts'

export const SERVER_ENTRY = '.output/server/index.mjs'
const BUILD_MANIFEST = '.output/public/_nuxt/builds/latest.json'
/* Inside `.output`: Nitro wipes it entirely, and the mark disappears together with the build it describes, whether a new one failed, was
   interrupted, or it was rebuilt bypassing the test stand. */
const BUILD_MARK = '.output/.test-stack'

/* Everything Nuxt and Nitro put into `.output`; what the project does not have is skipped. `.env.test` and `env` from `test/stack.ts` are
   inputs too: their values get baked in. `changelog` is the folder of news as `docs/voice.md` names it. */
const BUILD_INPUTS = [
  '.env.test',
  'app',
  'bun.lock',
  'bunfig.toml',
  'changelog',
  'layers',
  'modules',
  'nuxt.config.ts',
  'package.json',
  'packages',
  'patches',
  'public',
  'server',
  'shared',
  'test/stack.ts',
  'tsconfig.json',
]

/* Sources of the package itself: the project builds them too. The version shows in `bun.lock`,
   but before a release edits reach node_modules bypassing it. */
export const PACKAGE_SOURCES = fileURLToPath(new URL('../../', import.meta.url))

/** Identifier of the build on disk: the server of this build also returns it in a header. */
export function builtId(root: string): string | undefined {
  const manifest = join(root, BUILD_MANIFEST)
  if (!existsSync(manifest)) return undefined
  const { id }: { id?: string } = JSON.parse(readFileSync(manifest, 'utf8'))
  return id
}

/** Files of the directory including all nested ones, in alphabetical order; `node_modules` are excluded. */
export function filesOf(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !`/${relative(path, entry.parentPath)}`.includes('/node_modules'))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
}

/** The stand built what lies in `.output`: with the values of `.env.test` and without the marks of Sentry. */
export const isStandOutput = (root: string): boolean => existsSync(join(root, BUILD_MARK))

/** Whether the sources were edited after the build landed on disk. By time: a foreign build leaves no source fingerprint. */
export function isOutdated(root: string): boolean {
  const built = statSync(join(root, SERVER_ENTRY)).mtimeMs
  return BUILD_INPUTS.map((input) => join(root, input))
    .filter((path) => existsSync(path))
    .flatMap(filesOf)
    .some((file) => statSync(file).mtimeMs > built)
}

/** Files under these project paths, each with its inode and modification time; skips paths that don't exist. */
function stampsOf(root: string, paths: readonly string[]): Map<string, string> {
  const stamps = new Map<string, string>()
  for (const path of paths.map((input) => resolve(root, input))) {
    if (!existsSync(path)) continue
    for (const file of filesOf(path)) {
      const { ino, mtimeMs } = statSync(file)
      stamps.set(file, `${ino} ${mtimeMs}`)
    }
  }
  return stamps
}

/* By content, not by modification time: switching back to the previous branch doesn't trigger a rebuild. */
function hashFiles(files: Iterable<string>): string {
  const hash = createHash('sha256')
  for (const file of files) hash.update(`${file}\0`).update(readFileSync(file)).update('\0')
  return hash.digest('hex')
}

/** Fingerprint of the project's files and directories; skips those that don't exist. */
export const hashInputs = (root: string, paths: readonly string[]): string => hashFiles(stampsOf(root, paths).keys())

export interface TestBuild {
  /** Fingerprint of the sources. */
  hash: string
  /** Why `.output` is unfit; `undefined` means the test stand built it from these same sources. */
  stale: string | undefined
  /**
   * `nuxt build` with exactly this environment: `runtimeConfig: { x: process.env.X }` bakes the value into `.output`. Returns the exit code
   * and the sources that changed in the meantime: then there is no telling what it was built from, and such a build is not considered fit.
   */
  run: (env: Record<string, string>) => Promise<{ code: number | null; changed: string[] }>
}

export function testBuild(root: string, extraInputs: readonly string[], packageSources = PACKAGE_SOURCES): TestBuild {
  for (const input of extraInputs) {
    if (!existsSync(join(root, input))) throw new Error(`buildInputs: ${input} не найден`)
  }
  const read = (): Map<string, string> => stampsOf(root, [...BUILD_INPUTS, ...extraInputs, packageSources])
  const stamps = read()
  const hash = hashFiles(stamps.keys())
  const markFile = join(root, BUILD_MARK)

  let stale: string | undefined
  if (!existsSync(join(root, SERVER_ENTRY))) stale = 'нет .output'
  else if (!existsSync(markFile) || readFileSync(markFile, 'utf8') !== hash) stale = 'исходники или .output изменились'

  return {
    hash,
    stale,
    async run(env) {
      /* If the holder was killed mid-build, the build lives on and would write into the same `.output`. */
      await terminate(root, (argv, pid) => standBuildOf(argv, pid) !== undefined)
      const code = await execute(root, { ...env, [BUILD_KEY]: hash }, 'bun', ['--bun', 'nuxt', 'build'])
      /* Not by content: a source broken and then restored during the build is the same, yet it may have been built broken. */
      const now = read()
      const files = new Set([...stamps.keys(), ...now.keys()])
      const changed = [...files].filter((file) => stamps.get(file) !== now.get(file))
      if (code === 0 && changed.length === 0) writeFileSync(markFile, hash)
      return { code, changed: changed.map((file) => relative(root, file)) }
    },
  }
}
