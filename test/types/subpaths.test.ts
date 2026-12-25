import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import manifest from '../../package.json' with { type: 'json' }
import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* Исходники пакета проверяет TypeScript проекта, а там глобалы Nuxt (`$fetch`) и свои `lib`: код, чистый у нас, у потребителя бывает
   ошибкой. Каждый подпуть импортируется там, где его зовут. */

setDefaultTimeout(120_000)

const BROWSER = [
  './access',
  './access/client',
  './errors',
  './forms',
  './forms/dispute',
  './query',
  './query/notice',
  './version',
  './sign-in',
  './sign-in/form',
  './tables',
  './tables/data-table',
  './tables/date-presets',
  './tables/filter-bar',
  './tables/sortable-header',
  './people',
  './sessions/device',
  './live/client',
  './money',
  './operations/client',
  './uploads/client',
  './uploads/rules',
  './logger/client',
]
/* И в браузере, и на сервере. */
const SHARED = new Set([
  './access',
  './errors',
  './money',
  './people',
  './tables/date-presets',
  './sessions/device',
  './uploads/rules',
])
const subpaths = Object.keys(manifest.exports).filter(
  (name) => !['.', './package.json'].includes(name) && !name.endsWith('.css'),
)
const isTest = (name: string): boolean => name.startsWith('./test/') || name.startsWith('./cli/')
const browserOnly = new Set(BROWSER.filter((name) => !SHARED.has(name)))
/* Проект TypeScript, файл, который он видит, и подпути в нём. */
const places: [name: string, file: string, names: string[]][] = [
  ['app', 'app/utils/subpaths.ts', BROWSER],
  ['server', 'server/utils/subpaths.ts', subpaths.filter((name) => !isTest(name) && !browserOnly.has(name))],
  ['shared', 'shared/utils/subpaths.ts', [...SHARED]],
  ['node', 'modules/subpaths.ts', subpaths.filter(isTest)],
]

/* Соседи, которых установщик фикстуры не ставит сам; у имени со скоупом — весь каталог скоупа. */
const INSTALLED = new Set(['@sentry', 'nitro', 'nuxt', 'vue'])
const peers = [...new Set(Object.keys(manifest.peerDependencies).map((name) => name.split('/')[0]!))].filter(
  (name) => !INSTALLED.has(name),
)

let dir: string

async function run(...args: string[]): Promise<string> {
  const child = Bun.spawn(['bun', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  return code === 0 ? '' : `код ${code}\n${stdout}${stderr}`
}

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['@types', 'playwright-core', 'typescript', ...peers],
  })
  /* Раньше файлов: `modules/subpaths.ts` Nuxt исполнил бы как свой модуль. */
  expect(await run('--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare')).toBe('')
  for (const [, path, names] of places) {
    const imports = names.map((name, index) => `import * as part${index} from '@mttzzz/nuxt-stack${name.slice(1)}'`)
    const file = join(dir, path)
    await mkdir(join(file, '..'), { recursive: true })
    await Bun.write(
      file,
      `${imports.join('\n')}\n\nexport const parts: object[] = [${names.map((_, i) => `part${i}`).join(', ')}]\n`,
    )
  }
})
afterAll(() => removeFixture(dir))

test.each(places.map(([name]) => name))('подпути в проекте TypeScript %s', async (name) => {
  expect(await run('check', '-p', `.nuxt/tsconfig.${name}.json`)).toBe('')
})
