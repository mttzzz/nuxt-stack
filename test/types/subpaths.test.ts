import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import manifest from '../../package.json' with { type: 'json' }
import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* The project's TypeScript checks the package sources, and it has Nuxt globals (`$fetch`) and its own
   `lib`: code that is clean here can be an error for a consumer. Each subpath is imported where
   it is called. */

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
  './sidebar/menu',
  './sidebar/theme-button',
  './sidebar/top',
  './avatars/person',
  './avatars/names',
  './avatars/edit',
  './profile/board',
  './people',
  './sessions/device',
  './live/client',
  './realtime/client',
  './money',
  './operations/client',
  './uploads/client',
  './uploads/rules',
  './voice/client',
  './telegram/client',
  './voice/menu',
  './logger/client',
  './profile/devices',
]
/* Both in the browser and on the server. */
const SHARED = new Set([
  './access',
  './errors',
  './money',
  './people',
  './avatars/names',
  './tables/date-presets',
  './sessions/device',
  './uploads/rules',
])
const subpaths = Object.keys(manifest.exports).filter(
  (name) => !['.', './package.json'].includes(name) && !name.endsWith('.css'),
)
/* The gate is a program of its own, and its kit runs beside a portal, not in it. */
const isTest = (name: string): boolean => /^\.\/(?:test|cli|realtime\/gate)(?:\/|$)/u.test(name)
const browserOnly = new Set(BROWSER.filter((name) => !SHARED.has(name)))
/* A TypeScript project, a file it sees, and the subpaths in it. */
const places: [name: string, file: string, names: string[]][] = [
  ['app', 'app/utils/subpaths.ts', BROWSER],
  ['server', 'server/utils/subpaths.ts', subpaths.filter((name) => !isTest(name) && !browserOnly.has(name))],
  ['shared', 'shared/utils/subpaths.ts', [...SHARED]],
  ['node', 'modules/subpaths.ts', subpaths.filter(isTest)],
]

/* Peers that the fixture installer does not install itself; for a scoped name — the whole scope directory. */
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
  /* Before the files are written: Nuxt would execute `modules/subpaths.ts` as its own module. */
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
