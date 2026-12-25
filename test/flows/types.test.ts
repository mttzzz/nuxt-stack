import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Типы проекта: проверки лежат в самой фикстуре — верный код обязан собраться, под каждым `@ts-expect-error` — ошибка. */
test('работа без исхода, чужое имя и ритм не у того вида не собираются', async () => {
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
