import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { Report } from '../../src/test/inspect/findings.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { run } from '../test-kit/project.ts'

/* `nuxt-stack inspect` в собранном портале с каркасом Nuxt UI, входом, таблицей, формой и окном. */
setDefaultTimeout(900_000)

const CLI = 'node_modules/@mttzzz/nuxt-stack/src/cli/index.ts'
let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/portal'),
    project: ['@iconify-json', '@nuxt', '@playwright', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  server = spawnServer(dir, { SENTRY_DISABLED: '1' })
  origin = await listeningUrl(server)
})
afterAll(async () => {
  server?.kill()
  await server?.exited
  await removeFixture(dir)
})

beforeEach(() => rm(join(dir, 'test/known-findings.json'), { force: true }))

async function inspect(...args: string[]) {
  const { code, output } = await run(dir, ['bun', CLI, 'inspect', ...args], { STAND_URL: origin })
  const report: Report = await Bun.file(join(dir, '.tmp/inspect/pages.json')).json()
  return { code, output, report, keys: report.causes.map(({ key }) => key) }
}

const PLANTED = [
  'заголовок пропал | /orders | div{left} > h1{title}',
  'мусор в тексте | /orders/[id] | div{body} > p',
  'отказ записи: молчит | /settings | div{content} > div{footer} > button{base}',
  'сбой: выдан за пустоту | /orders | страница',
  'страница роли открыта, а запрос отказан | * | # GET /api/settings',
]

describe('nuxt-stack inspect', () => {
  test('осматривает весь портал, называет пять нарочных поломок и кончается сам', async () => {
    const { code, output, report, keys } = await inspect()
    console.log(output)
    expect(report.failures).toEqual([])
    expect(report).toMatchObject({ isComplete: true, pages: 5 })
    expect(keys).toEqual(expect.arrayContaining(PLANTED))
    expect(code).toBe(1)
  })
})
