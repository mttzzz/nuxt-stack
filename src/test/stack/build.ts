import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { BUILD_KEY, execute, standBuildOf, terminate } from './processes.ts'

export const SERVER_ENTRY = '.output/server/index.mjs'
const BUILD_MANIFEST = '.output/public/_nuxt/builds/latest.json'
/* Внутри `.output`: Nitro сносит его целиком, и отметка исчезает вместе со сборкой, о которой говорит, — упала новая, прервали её или
   пересобрали мимо стенда. */
const BUILD_MARK = '.output/.test-stack'

/* Всё, что Nuxt и Nitro кладут в `.output`; чего в проекте нет, пропускается. `.env.test` и `env` из `test/stack.ts` — тоже вход: их
   значения запекаются. */
const BUILD_INPUTS = [
  '.env.test',
  'app',
  'bun.lock',
  'bunfig.toml',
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

/* Исходники самого пакета: проект собирает и их. Версию видно по `bun.lock`, но до выпуска правки приезжают в node_modules мимо него. */
export const PACKAGE_SOURCES = fileURLToPath(new URL('../../', import.meta.url))

/** Идентификатор сборки, которая лежит на диске: его же сервер этой сборки отдаёт заголовком. */
export function builtId(root: string): string | undefined {
  const manifest = join(root, BUILD_MANIFEST)
  if (!existsSync(manifest)) return undefined
  const { id }: { id?: string } = JSON.parse(readFileSync(manifest, 'utf8'))
  return id
}

/** Файлы каталога со всеми вложенными, по алфавиту; `node_modules` не входят. */
export function filesOf(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !`/${relative(path, entry.parentPath)}`.includes('/node_modules'))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
}

/** The stand built what lies in `.output`: with the values of `.env.test` and without the marks of Sentry. */
export const isStandOutput = (root: string): boolean => existsSync(join(root, BUILD_MARK))

/** Правили ли исходники после того, как сборка легла на диск. По времени: чужая сборка отпечатка исходников не оставляет. */
export function isOutdated(root: string): boolean {
  const built = statSync(join(root, SERVER_ENTRY)).mtimeMs
  return BUILD_INPUTS.map((input) => join(root, input))
    .filter((path) => existsSync(path))
    .flatMap(filesOf)
    .some((file) => statSync(file).mtimeMs > built)
}

/** Файлы по этим путям проекта, у каждого — inode и время правки; каких путей нет, пропускает. */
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

/* По содержимому, а не по времени правки: возврат на прежнюю ветку не пересобирает заново. */
function hashFiles(files: Iterable<string>): string {
  const hash = createHash('sha256')
  for (const file of files) hash.update(`${file}\0`).update(readFileSync(file)).update('\0')
  return hash.digest('hex')
}

/** Отпечаток файлов и каталогов проекта; каких нет, пропускает. */
export const hashInputs = (root: string, paths: readonly string[]): string => hashFiles(stampsOf(root, paths).keys())

export interface TestBuild {
  /** Отпечаток исходников. */
  hash: string
  /** Почему `.output` не годится; `undefined` — собран стендом из этих же исходников. */
  stale: string | undefined
  /**
   * `nuxt build` ровно с этим окружением: `runtimeConfig: { x: process.env.X }` запекает значение в `.output`. Отдаёт код и исходники,
   * которые тем временем изменились: из чего собрано, тогда не сказать, и годной такая сборка не считается.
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
      /* Держателя убили посреди сборки — она живёт дальше и писала бы в тот же `.output`. */
      await terminate(root, (argv, pid) => standBuildOf(argv, pid) !== undefined)
      const code = await execute(root, { ...env, [BUILD_KEY]: hash }, 'bun', ['--bun', 'nuxt', 'build'])
      /* Не по содержимому: исходник, который за время сборки сломали и вернули, прежний, а собраться мог сломанным. */
      const now = read()
      const files = new Set([...stamps.keys(), ...now.keys()])
      const changed = [...files].filter((file) => stamps.get(file) !== now.get(file))
      if (code === 0 && changed.length === 0) writeFileSync(markFile, hash)
      return { code, changed: changed.map((file) => relative(root, file)) }
    },
  }
}
