import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { execute, isStandBuild, terminate } from './processes.ts'

export const SERVER_ENTRY = '.output/server/index.mjs'
const BUILD_MANIFEST = '.output/public/_nuxt/builds/latest.json'
const BUILD_MARK = '.tmp/test-stack/build'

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
const PACKAGE_SOURCES = fileURLToPath(new URL('../../', import.meta.url))

/** Идентификатор сборки, которая лежит на диске: его же сервер этой сборки отдаёт заголовком. */
export function builtId(root: string): string | undefined {
  const manifest = join(root, BUILD_MANIFEST)
  if (!existsSync(manifest)) return undefined
  const { id }: { id?: string } = JSON.parse(readFileSync(manifest, 'utf8'))
  return id
}

function filesOf(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !`/${relative(path, entry.parentPath)}`.includes('/node_modules'))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
}

/** Правили ли исходники после того, как сборка легла на диск. По времени: чужая сборка отпечатка исходников не оставляет. */
export function isOutdated(root: string): boolean {
  const built = statSync(join(root, SERVER_ENTRY)).mtimeMs
  return BUILD_INPUTS.map((input) => join(root, input))
    .filter((path) => existsSync(path))
    .flatMap(filesOf)
    .some((file) => statSync(file).mtimeMs > built)
}

/* По содержимому, а не по времени правки: возврат на прежнюю ветку не пересобирает заново. */
function hashInputs(root: string, extra: readonly string[], packageSources: string): string {
  for (const input of extra) {
    if (!existsSync(join(root, input))) throw new Error(`buildInputs: ${input} не найден`)
  }
  const hash = createHash('sha256')
  for (const path of [...[...BUILD_INPUTS, ...extra].map((input) => join(root, input)), packageSources]) {
    if (!existsSync(path)) continue
    for (const file of filesOf(path)) hash.update(`${file}\0`).update(readFileSync(file)).update('\0')
  }
  return hash.digest('hex')
}

export interface TestBuild {
  /** Отпечаток исходников. */
  hash: string
  /** Почему `.output` не годится; `undefined` — собран стендом из этих же исходников. */
  stale: string | undefined
  /** `nuxt build` ровно с этим окружением: `runtimeConfig: { x: process.env.X }` запекает значение в `.output`. */
  run: (env: Record<string, string>) => Promise<void>
}

export function testBuild(root: string, extraInputs: readonly string[], packageSources = PACKAGE_SOURCES): TestBuild {
  const hash = hashInputs(root, extraInputs, packageSources)
  const markFile = join(root, BUILD_MARK)
  /* Вместе с id: `.output`, пересобранный мимо стенда, несёт настоящие секреты, хотя исходники те же. */
  const mark = (): string => `${hash} ${builtId(root)}`

  let stale: string | undefined
  if (!existsSync(join(root, SERVER_ENTRY))) stale = 'нет .output'
  else if (!existsSync(markFile) || readFileSync(markFile, 'utf8') !== mark())
    stale = 'исходники или .output изменились'

  return {
    hash,
    stale,
    async run(env) {
      /* До сборки, а не после: упавшая или прерванная оставляет половину `.output`, и прежняя отметка выдала бы её за готовую. */
      rmSync(markFile, { force: true })
      /* Держателя убили посреди сборки — она живёт дальше и писала бы в тот же `.output`. */
      await terminate(root, isStandBuild)
      const code = await execute(root, env, 'bun', ['--bun', 'nuxt', 'build'])
      if (code !== 0) throw new Error(`nuxt build упал с кодом ${code}`)
      mkdirSync(dirname(markFile), { recursive: true })
      writeFileSync(markFile, mark())
    },
  }
}
