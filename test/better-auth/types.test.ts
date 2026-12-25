import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Types of a project with `portal()`: the `customSession` fields in the tab and the endpoints of neighboring
   plugins on the server. The checks are in the fixture itself: correct code must compile, and there must be
   an error under every `@ts-expect-error`. */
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
