import { afterAll, expect, it } from 'bun:test'
import { join } from 'node:path'

import { testBuild } from '../../src/test/stack/build.ts'
import { createFakeProject } from './helpers/fake-project.ts'

const project = createFakeProject(0)
afterAll(() => project.remove())

it.each([
  ['самого пакета, даже без новой версии', 'node_modules/@my/stack/src/module.ts'],
  ['слоя', 'layers/base/app/app.vue'],
  ['новости', 'changelog/2026-12-28.md'],
])('правка %s — новая сборка', async (_name, file) => {
  const build = () => testBuild(project.root, [], join(project.root, 'node_modules/@my/stack/src'))
  project.write(file, 'было')
  await build().run({ PATH: process.env.PATH ?? '' })
  expect(build().stale).toBeUndefined()

  project.write(file, 'стало')
  expect(build().stale).toBe('исходники или .output изменились')
})
