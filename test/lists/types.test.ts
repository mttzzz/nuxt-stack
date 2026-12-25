import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Consumer types: the checks are in the fixture itself (fixtures/types): correct code must compile,
   code under `@ts-expect-error` must be an error. */

test('строка, ключи сортировки и фильтры выводятся без аннотаций', async () => {
  const child = Bun.spawn(['bun', 'check', '-p', join(import.meta.dir, 'fixtures/types/tsconfig.json')], {
    cwd: join(import.meta.dir, '../..'),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  expect(code === 0 ? '' : `${stdout}${stderr}`).toBe('')
}, 120_000)
