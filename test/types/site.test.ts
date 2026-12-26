import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* A project without Nuxt UI and without the optional peers: what they declare (`ui` in the app config) is not there, and the module itself
   has to type-check all the same. */

setDefaultTimeout(120_000)

let dir: string

async function run(...args: string[]): Promise<string> {
  const child = Bun.spawn(['bun', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  return code === 0 ? '' : `code ${code}\n${stdout}${stderr}`
}

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/site'),
    project: ['@types', 'typescript'],
    /* What a site has no use for and does not install. */
    missing: ['@nuxt/ui', '@tanstack', 'better-auth', 'drizzle-orm', 'ioredis', 'pg-boss', 'postgres', 'zod'],
  })
  expect(await run('--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare')).toBe('')
})
afterAll(() => removeFixture(dir))

test.each(['app', 'server', 'shared', 'node'])('a site without Nuxt UI: the types of its project %s', async (name) => {
  expect(await run('check', '-p', `.nuxt/tsconfig.${name}.json`)).toBe('')
})
