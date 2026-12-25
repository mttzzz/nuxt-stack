import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Типы проекта с `portal()`: поля `customSession` во вкладке и ручки соседних плагинов на сервере. Проверки — в самой фикстуре: верный код
   обязан собраться, а под каждым `@ts-expect-error` — ошибка. */
test('portal() не портит типы соседних плагинов', async () => {
  const child = Bun.spawn(['bun', 'check', '-p', join(import.meta.dir, 'fixtures/types/tsconfig.json')], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
  ])
  expect((await child.exited) === 0 ? '' : stdout + stderr).toBe('')
})
