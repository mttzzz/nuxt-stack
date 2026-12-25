import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { timing } from '../../../src/test/stack/runs.ts'

const STACK = join(import.meta.dirname, '../../../src/test/stack')

/* Вместо Nuxt — программа, которая кладёт в `.output` то же, на что опирается стенд: сервер с подписью сборки и её манифест. Настоящую
   сборку проверяет nuxt.test.ts. Прерванная на `.tmp/build-ms`, она, как и настоящая, оставляет новый сервер рядом с прежним манифестом. */
const FAKE_NUXT = `#!/usr/bin/env bun
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
mkdirSync('.tmp', { recursive: true })
const ms = existsSync('.tmp/build-ms') ? Number(readFileSync('.tmp/build-ms', 'utf8')) : 0
appendFileSync('.tmp/builds', 'сборка\\n')
if (process.env.BREAK_BUILD) process.exit(3)
const id = crypto.randomUUID()
mkdirSync('.output/server', { recursive: true })
mkdirSync('.output/public/_nuxt/builds', { recursive: true })
writeFileSync('.output/server/index.mjs', 'throw new Error("половина сборки")')
await Bun.sleep(ms)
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
    return Response.json(url.endsWith('/env') ? process.env : { status: 'ready' }, { headers })
  },
})
\`)
`

const MIGRATE = `import postgres from '${join(import.meta.dirname, '../../../node_modules/postgres')}'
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
  /** Сколько раз собирали (`builds`) и сколько раз запускали сервер (`starts`). */
  count: (what: 'builds' | 'starts') => number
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
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
  project.write('package.json', '{ "name": "my-app", "type": "module" }\n')
  project.write('server/api/items.get.ts', 'export default () => []\n')
  project.write('.env.test', '# тестовые значения\nNUXT_SECRET=dummy\nNUXT_KEPT=dummy\n')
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
