import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* Consumer types: `nuxt prepare` and `bun check` of each of its TypeScript projects. The checks are in the
   fixture itself (fixtures/types): correct code must compile, and under each `@ts-expect-error` there is an
   error. */

setDefaultTimeout(60_000)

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
    fixture: join(import.meta.dir, 'fixtures/types'),
    project: ['better-auth', '@types', 'typescript'],
  })
  expect(await run('--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare')).toBe('')
})
afterAll(() => removeFixture(dir))

test.each(['server', 'app', 'shared', 'node'])('проект TypeScript %s', async (name) => {
  expect(await run('check', '-p', `.nuxt/tsconfig.${name}.json`)).toBe('')
})
