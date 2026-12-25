import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { cp } from 'node:fs/promises'
import { join } from 'node:path'

import { removeFixture } from '../sentry/helpers/app.ts'
import { installProject, run } from '../test-kit/project.ts'

/* Projects draw the package's table in their component tests too: their stubs have to be enough for it. */
setDefaultTimeout(120_000)

let dir: string

beforeAll(async () => {
  dir = await installProject('component', ['unimport', '@happy-dom/global-registrator'])
  await cp(join(dir, 'vendor'), join(dir, 'node_modules'), { recursive: true })
  await Promise.all(
    ['Checkbox', 'Empty', 'Table'].map((name) =>
      Bun.write(join(dir, `node_modules/ui-lib/components/${name}.vue`), '<template><i /></template>'),
    ),
  )
  await cp(join(import.meta.dir, 'fixtures/data-table.dom.ts'), join(dir, 'test/data-table.dom.ts'))
  const prepared = await run(dir, ['bun', '--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare'], {
    NUXT_TELEMETRY_DISABLED: '1',
  })
  if (prepared.code !== 0) throw new Error(prepared.output)
})
afterAll(() => removeFixture(dir))

test('happy-dom and the stubs of a project', async () => {
  const command = ['bun', 'test', '--isolate', '--preload', './preload.ts', './test/data-table.dom.ts']
  const result = await run(dir, command)
  expect(result.output).not.toContain('(fail)')
  expect(result).toMatchObject({ code: 0, passed: 1 })
})
