import { afterAll, beforeAll, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, globSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { startBun } from '../stack/helpers/process.ts'

/* Настоящий Nuxt: `.nuxt` после пропуска — тот же, какой он сделал бы сам. */

setDefaultTimeout(300_000)

let root: string
beforeAll(async () => {
  root = await installFixture({ fixture: join(import.meta.dirname, 'fixtures/app') })
  mkdirSync(join(root, 'node_modules/.bin'), { recursive: true })
  symlinkSync('../nuxt/bin/nuxt.mjs', join(root, 'node_modules/.bin/nuxt'))
})
afterAll(() => removeFixture(root))

async function bun(...args: string[]): Promise<string> {
  const running = startBun(root, args, { NUXT_TELEMETRY_DISABLED: '1' })
  if ((await running.exited) !== 0) throw new Error(running.output())
  return running.output()
}
const prepare = (): Promise<string> => bun('node_modules/@mttzzz/nuxt-stack/src/cli/index.ts', 'prepare')
const nuxtPrepare = (): Promise<string> => bun('--bun', 'nuxt', 'prepare')

/** То, что читают проверки: объявления и настройки TypeScript. */
const generated = (): Record<string, string> =>
  Object.fromEntries(
    globSync('.nuxt/**/*.{d.ts,json}', { cwd: root })
      .filter((file) => file !== '.nuxt/nuxt.json')
      .toSorted()
      .map((file) => [file, readFileSync(join(root, file), 'utf8')]),
  )

function edit(file: string, from: string, to: string): void {
  const text = readFileSync(join(root, file), 'utf8')
  if (!text.includes(from)) throw new Error(`${file}: нет «${from}»`)
  writeFileSync(join(root, file), text.replace(from, to))
}

it('правки кода .nuxt не меняют, и подготовки нет; новые имена меняют, и она есть', async () => {
  expect(await prepare()).toContain('Types generated')
  const before = generated()
  expect(Object.keys(before)).toContain('.nuxt/types/typed-router.d.ts')
  expect(Object.keys(before)).toContain('.nuxt/tsconfig.app.json')

  edit('app/pages/index.vue', 'const count = 1', 'const count = 2')
  edit('app/pages/orders/[id].vue', '<p>Заказ</p>', '<h1>Заказ</h1>')
  edit('app/components/Price.vue', 'value: number', 'value: number; bold?: boolean')
  edit('app/layouts/default.vue', '<main>', '<main class="page">')
  edit('server/api/orders.get.ts', 'findOrders()', 'findOrders().slice(0, 10)')
  expect(await prepare()).toContain('nuxt prepare не нужен')
  await nuxtPrepare()
  expect(generated()).toEqual(before)
  /* Сам Nuxt убрал отметку вместе с прежним каталогом. */
  expect(existsSync(join(root, '.nuxt/nuxt-stack.prepared'))).toBe(false)
  expect(await prepare()).toContain('Types generated')

  edit('app/pages/index.vue', "name: 'home'", "name: 'start'")
  edit('app/utils/price.ts', 'formatPrice', 'formatMoney')
  edit('server/utils/orders.ts', 'findOrders', 'listOrders')
  writeFileSync(join(root, 'app/components/Total.vue'), '<template><b /></template>\n')
  expect(await prepare()).toContain('Types generated')
  const after = generated()
  expect(after['.nuxt/types/typed-router.d.ts']).toContain("'start': RouteRecordInfo<")
  expect(after['.nuxt/types/imports.d.ts']).toContain('const formatMoney:')
  expect(after['.nuxt/components.d.ts']).toContain('const Total:')
  expect(after['.nuxt/types/server-imports.d.ts']).toContain('listOrders')
})
