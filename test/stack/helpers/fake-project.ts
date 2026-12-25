import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { timing } from '../../../src/test/stack/runs.ts'

const STACK = join(import.meta.dirname, '../../../src/test/stack')

/* Instead of Nuxt, a program that puts into `.output` the same things the stand relies on: a server with the
   build signature and its manifest. The real build is checked by nuxt.test.ts. Like the real one, it reads
   the sources as it goes, and removes the previous `.output` only before building the server. */
const FAKE_NUXT = `#!/usr/bin/env bun
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
const SOURCE = 'server/api/items.get.ts'
mkdirSync('.tmp', { recursive: true })
const ms = existsSync('.tmp/build-ms') ? Number(readFileSync('.tmp/build-ms', 'utf8')) : 0
appendFileSync('.tmp/builds', 'сборка\\n')
if (process.env.BREAK_BUILD) process.exit(3)
const id = crypto.randomUUID()
const held = async (at) => { while (existsSync('.tmp/hold-' + at)) await Bun.sleep(20) }
await Bun.sleep(ms / 2)
await held('read')
const source = readFileSync(SOURCE, 'utf8')
appendFileSync('.tmp/reads', 'прочла\\n')
if (existsSync('.tmp/build-edits')) appendFileSync(SOURCE, '// правка\\n')
rmSync('.output', { recursive: true, force: true })
mkdirSync('.output/server', { recursive: true })
writeFileSync('.output/server/index.mjs', 'throw new Error("половина сборки")')
await Bun.sleep(ms / 2)
await held('end')
if (source.includes('ошибка')) process.exit(3)
mkdirSync('.output/public/_nuxt/builds', { recursive: true })
writeFileSync('.output/public/_nuxt/builds/latest.json', JSON.stringify({ id }))
writeFileSync('.output/build-env.json', JSON.stringify(process.env))
writeFileSync('.output/server/index.mjs', \`
import { appendFileSync, existsSync } from 'node:fs'
if (process.env.CRASH) process.exit(7)
if (process.env.DEAF) process.on('SIGTERM', () => {})
appendFileSync('.tmp/starts', 'запуск\\\\n')
while (existsSync('.tmp/not-listening')) await Bun.sleep(20)
const headers = { 'x-app-build-id': '\${id}' }
Bun.serve({
  port: Number(process.env.PORT),
  hostname: '127.0.0.1',
  fetch({ url }) {
    if (existsSync('.tmp/unhealthy')) return Response.json({ status: 'базы нет' }, { status: 503, headers })
    if (url.endsWith('/source')) return new Response(\${JSON.stringify(source)}, { headers })
    return Response.json(url.endsWith('/env') ? process.env : { status: 'ready' }, { headers })
  },
})
\`)
`

const MIGRATE = `import { appendFileSync, readdirSync } from 'node:fs'
import postgres from '${join(import.meta.dirname, '../../../node_modules/postgres')}'
appendFileSync('.tmp/migrations', readdirSync('drizzle').toSorted().join(' ') + '\\n')
const sql = postgres(process.env.POSTGRES_URL, { onnotice: () => {} })
await sql\`create table if not exists migrated (secret text, callback text)\`
await sql\`insert into migrated values (\${process.env.NUXT_SECRET ?? ''}, \${process.env.NUXT_CALLBACK_URL ?? ''})\`
await sql.end()
`

export interface FakeProject {
  root: string
  port: number
  write: (file: string, text: string) => void
  readJson: (file: string) => Record<string, string>
  /** How many times a build ran, a build read the sources, migrations were applied and the server was started. */
  count: (what: 'builds' | 'reads' | 'migrations' | 'starts') => number
  /** The build freezes before reading the sources (`read`), or after reading them but before finishing (`end`), until released. */
  hold: (at: 'read' | 'end') => void
  release: (at: 'read' | 'end') => void
  remove: () => void
}

export type Limits = Partial<typeof timing>

export function createFakeProject(port: number, stackOptions = '', limits: Limits = {}): FakeProject {
  const root = mkdtempSync(join(tmpdir(), 'test-stack-'))
  const project: FakeProject = {
    root,
    port,
    write(file, text) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    },
    readJson: (file) => JSON.parse(readFileSync(join(root, file), 'utf8')),
    count(what) {
      const file = join(root, '.tmp', what)
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').length : 0
    },
    hold: (at) => project.write(`.tmp/hold-${at}`, ''),
    release: (at) => rmSync(join(root, `.tmp/hold-${at}`)),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
  project.write('package.json', '{ "name": "my-app", "type": "module" }\n')
  project.write('server/api/items.get.ts', 'export default () => []\n')
  project.write('.env.test', '# тестовые значения\nNUXT_SECRET=dummy\nNUXT_KEPT=dummy\n')
  project.write('drizzle/0001_init/migration.sql', 'select 1;\n')
  project.write('scripts/migrate.ts', MIGRATE)
  project.write(
    'test/stack.ts',
    `import { defineTestStack } from '${STACK}/index.ts'
import { timing } from '${STACK}/runs.ts'

Object.assign(timing, ${JSON.stringify({ lingerMs: 1_000, ...limits })})

export default defineTestStack({
  port: ${port},
  dbBase: 'my_app_test',
  migrate: ['bun', 'scripts/migrate.ts'],
  envWhitelist: ['NUXT_KEPT'],
  env: ({ host }) => ({ NUXT_CALLBACK_URL: \`\${host}/callback\` }),
  prepare: async ({ dbName }) => ({ PREPARED_FOR: dbName }),
  ${stackOptions}
})
`,
  )
  project.write('node_modules/.bin/nuxt', FAKE_NUXT)
  chmodSync(join(root, 'node_modules/.bin/nuxt'), 0o755)
  return project
}
