import { describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { FakeProject } from './helpers/fake-project.ts'
import { startCli } from './helpers/process.ts'
import { gone, isUp, logOf, PRELOAD, until, useStands } from './helpers/stands.ts'

/* Исходники изменились после сборки. */

const { env, createProject, startRun } = useStands('stale')

const LONG_LINGER = { lingerMs: 30_000 }
const SOURCE = 'server/api/items.get.ts'
const REBUILD = '• исходники или .output изменились — поднимаю стенд заново (.tmp/test-stack/server.log)'
const EDITING_TEST = `import { it } from 'bun:test'

it('правит исходник', () => Bun.write('${SOURCE}', 'export default () => [1]'))
`

describe('стенд прогонов', () => {
  it.each<[string, (project: FakeProject) => Promise<void> | void]>([
    ['исходника', ({ write }) => write(SOURCE, 'export default () => [1]\n')],
    [
      'описания стенда — его `env` запекается в сборку —',
      async ({ root, write }) => write('test/stack.ts', `${await Bun.file(`${root}/test/stack.ts`).text()}// правка\n`),
    ],
  ])('правка %s между прогонами: новая сборка и новый сервер', async (_name, edit) => {
    const project = await createProject('', LONG_LINGER)
    const first = startRun(project, 'первый')
    const before = await first.started()
    await first.finish()
    await edit(project)

    const second = startRun(project, 'второй')
    expect(await second.started()).not.toBe(before)
    expect(second.output()).toContain(REBUILD)
    expect(await second.finish()).toBe(0)
    expect([project.count('builds'), project.count('starts')]).toEqual([2, 2])
  })

  it('на прежней сборке ещё идёт прогон — новый ждёт его конца', async () => {
    const project = await createProject()
    const old = startRun(project, 'прежний')
    const build = await old.started()
    project.write(SOURCE, 'export default () => [1]\n')

    const next = startRun(project, 'новый')
    await next.printed(`но на стенде идёт другой прогон (pid ${old.pid}) — жду его конца`)
    /* Ожидание, которое ничего не ждёт, успело бы здесь пересобрать. */
    await delay(700)
    expect(project.count('builds')).toBe(1)

    /* Внутри прогона проверяется, что сервер под ним до конца был один. */
    expect(await old.finish()).toBe(0)
    expect(await next.started()).not.toBe(build)
    expect(await next.finish()).toBe(0)
    await gone(project)
    expect([project.count('builds'), project.count('starts')]).toEqual([2, 2])
  })

  it('конца соседа ждут два воркера одного прогона — дожидаются оба, а не друг друга', async () => {
    const project = await createProject()
    const old = startRun(project, 'прежний')
    await old.started()
    project.write(SOURCE, 'export default () => [1]\n')
    /* Вывод воркера Bun показывает, лишь когда файл кончится: о том, что оба ждут, говорят файлы. Второй замирает, пока первый принимает
       новый стенд, и, очнувшись, застаёт на нём свой же прогон. */
    project.write(
      'test/preload.ts',
      `import { readFileSync, writeFileSync } from 'node:fs'

const worker = process.env.BUN_TEST_WORKER_ID
const freeze = () => {
  while (readFileSync('.tmp/builds', 'utf8').trim().split('\\n').length < 2) Bun.sleepSync(20)
}
console.error = (line) => {
  if (!line.includes('жду его конца')) return
  writeFileSync('.tmp/waits-' + worker, '')
  if (worker === '2') setTimeout(freeze, 50)
}
${PRELOAD}`,
    )
    const next = startRun(project, 'новый', ['--parallel=2'], ['./test/run.test.ts', './test/second.test.ts'])
    await until('оба воркера ждут', () =>
      ['1', '2'].every((worker) => existsSync(join(project.root, `.tmp/waits-${worker}`))),
    )
    await delay(700)
    expect(project.count('builds')).toBe(1)

    expect(await old.finish()).toBe(0)
    expect(await next.finish()).toBe(0)
    expect(next.output()).toContain('2 pass')
    expect([project.count('builds'), project.count('starts')]).toEqual([2, 2])
  })

  it('правка посреди прогона его не касается: ни пересборки, ни отказа', async () => {
    const project = await createProject()
    project.write('test/edit.test.ts', EDITING_TEST)
    const run = startRun(project, 'один', ['--isolate'], ['./test/edit.test.ts', './test/run.test.ts'])
    expect(await run.finish()).toBe(0)
    expect(run.output()).toContain('2 pass')
    expect(run.output()).not.toContain('исходники')
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  })

  it('тест сам запускает программу, которой нужен стенд, — это тот же прогон, а не новый, ждущий конца прежнего', async () => {
    const project = await createProject()
    const nested = `import { expect, it } from 'bun:test'

it('программа внутри прогона', async () => {
  await Bun.write('${SOURCE}', 'export default () => [1]')
  expect(await Bun.spawn(['bun', 'test/preload.ts'], { stdio: ['ignore', 'inherit', 'inherit'] }).exited).toBe(0)
}, 5_000)
`
    project.write('test/nested.test.ts', nested)
    expect(await startRun(project, 'один', [], ['./test/nested.test.ts']).exited).toBe(0)
    expect(project.count('builds')).toBe(1)
  })

  it('прогон прервали и сразу запустили с исправлением — доделывать прежнюю сборку никто не ждёт', async () => {
    const project = await createProject('', LONG_LINGER)
    project.write('.tmp/build-ms', '60000')
    const first = startRun(project, 'прерван')
    await until('сборка началась', () => project.count('builds') === 1)
    first.kill('SIGINT')
    await first.exited

    project.write('.tmp/build-ms', '0')
    project.write(SOURCE, 'export default () => [1]\n')
    const second = startRun(project, 'исправлен')
    expect(await second.finish()).toBe(0)
    expect(project.count('starts')).toBe(1)
  })

  it('.output пересобрали мимо стенда — новый прогон поднимает стенд заново', async () => {
    const project = await createProject('', LONG_LINGER)
    expect(await startRun(project, 'первый').finish()).toBe(0)
    await until('стенд поднят', () => logOf(project).includes('preview ready on'))
    project.write('.output/public/_nuxt/builds/latest.json', '{ "id": "мимо" }')
    const second = startRun(project, 'второй')
    expect(await second.finish()).toBe(0)
    expect(second.output()).toContain(REBUILD)
  })
})

describe('стенд, поднятый руками', () => {
  it('отказ со словами, что делать, а сам стенд цел', async () => {
    const project = await createProject()
    const manual = startCli(project.root, ['test:server'], env)
    await manual.printed('preview ready')
    project.write(SOURCE, 'export default () => [1]\n')

    const run = startRun(project, 'один', ['--isolate'], ['./test/run.test.ts', './test/second.test.ts'])
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('2 fail')
    expect(run.output()).toContain('Исходники или .output изменились, а стенд поднят руками')
    expect(run.output()).toContain('Ctrl+C или bun run test:down')
    expect(await isUp(project)).toBe(true)
    expect(project.count('builds')).toBe(1)

    manual.kill('SIGINT')
    await manual.exited
    expect(await startRun(project, 'второй').finish()).toBe(0)
    expect(project.count('builds')).toBe(2)
  })

  it('правка посреди прогона его не касается', async () => {
    const project = await createProject()
    await startCli(project.root, ['test:server'], env).printed('preview ready')
    project.write('test/edit.test.ts', EDITING_TEST)
    const run = startRun(project, 'один', ['--isolate'], ['./test/edit.test.ts', './test/run.test.ts'])
    expect(await run.finish()).toBe(0)
    expect(run.output()).toContain('2 pass')
  })
})
