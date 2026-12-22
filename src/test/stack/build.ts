import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SERVER_ENTRY = '.output/server/index.mjs'
const BUILD_MANIFEST = '.output/public/_nuxt/builds/latest.json'
const BUILD_MARK = '.tmp/test-stack/build'

/* Всё, что Nuxt и Nitro кладут в `.output`; чего в проекте нет, пропускается. `.env.test` — тоже вход: его значения запекаются. */
const BUILD_INPUTS = [
  '.env.test',
  'app',
  'bun.lock',
  'bunfig.toml',
  'modules',
  'nuxt.config.ts',
  'package.json',
  'packages',
  'patches',
  'public',
  'server',
  'shared',
  'tsconfig.json',
]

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
    .filter((entry) => entry.isFile() && !entry.parentPath.includes('/node_modules'))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
}

/* По содержимому, а не по времени правки: возврат на прежнюю ветку не пересобирает заново. */
function hashInputs(root: string, extra: readonly string[]): string {
  for (const input of extra) {
    if (!existsSync(join(root, input))) throw new Error(`buildInputs: ${input} не найден`)
  }
  const hash = createHash('sha256')
  for (const input of [...BUILD_INPUTS, ...extra]) {
    const path = join(root, input)
    if (!existsSync(path)) continue
    for (const file of filesOf(path)) hash.update(`${file}\0`).update(readFileSync(file)).update('\0')
  }
  return hash.digest('hex')
}

export interface TestBuild {
  /** Почему `.output` не годится; `undefined` — собран стендом из этих же исходников. */
  stale: string | undefined
  /** `nuxt build` ровно с этим окружением: `runtimeConfig: { x: process.env.X }` запекает значение в `.output`. */
  run: (env: Record<string, string>) => void
}

export function testBuild(root: string, extraInputs: readonly string[]): TestBuild {
  const hash = hashInputs(root, extraInputs)
  const markFile = join(root, BUILD_MARK)
  /* Вместе с id: `.output`, пересобранный мимо стенда, несёт настоящие секреты, хотя исходники те же. */
  const mark = (): string => `${hash} ${builtId(root)}`

  let stale: string | undefined
  if (!existsSync(join(root, SERVER_ENTRY))) stale = 'нет .output'
  else if (!existsSync(markFile) || readFileSync(markFile, 'utf8') !== mark())
    stale = 'исходники или .output изменились'

  return {
    stale,
    run(env) {
      const { status } = spawnSync('bun', ['--bun', 'nuxt', 'build'], { cwd: root, env, stdio: 'inherit' })
      if (status !== 0) {
        /* Упавшая сборка оставляет половину `.output`: прежняя отметка выдала бы её за готовую. */
        rmSync(markFile, { force: true })
        throw new Error(`nuxt build упал с кодом ${status}`)
      }
      mkdirSync(dirname(markFile), { recursive: true })
      writeFileSync(markFile, mark())
    },
  }
}
