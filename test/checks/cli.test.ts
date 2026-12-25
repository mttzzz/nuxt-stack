import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { openChecksDatabase } from './database.ts'

/* `nuxt-stack data-checks` on a copy of the data: a separate process in the project directory. */

setDefaultTimeout(30_000)

const CLI = join(import.meta.dir, '../../src/cli/index.ts')
const PROJECT = join(import.meta.dir, 'fixtures/cli')

const database = await openChecksDatabase(113)

beforeAll(async () => {
  await database.reset()
  await database.put(0, 1, 2, 3)
})
afterAll(() => database.client.end())

async function ask(...args: string[]) {
  const child = Bun.spawn([process.execPath, CLI, 'data-checks', ...args], {
    cwd: PROJECT,
    env: { ...process.env, POSTGRES_URL: database.url },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  return { code, lines: stdout.trim().split('\n'), stderr }
}

test('чисто не всё — называет строки, причины и лишние исключения, код 1', async () => {
  const { code, lines, stderr } = await ask()

  expect(lines).toEqual([
    '✗ orders.empty: заказ без позиций, строк 2: 1, 2; исключения больше не нужны: 9',
    '✗ orders.broken: ответа нет: relation "no_such_table" does not exist',
    expect.stringMatching(/^вопросов 3 за [\d.]+ с, чисто у 1$/u),
  ])
  expect([code, stderr]).toEqual([1, ''])
  /* A run on a copy remembers nothing: at night on production these rows will still be reported. */
  expect([...(await database.client`select * from nuxt_stack_checks.answers`)]).toEqual([])
})

test('чисто у всех — код 0; файла нет — сказано, что в нём должно быть', async () => {
  expect(await ask('server/clean.ts')).toMatchObject({ code: 0, lines: [expect.stringContaining('чисто у 1')] })
  expect(await ask('server/missing.ts')).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('Нет server/missing.ts'),
  })
})
