import { describe, expect, it } from 'bun:test'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { FakeProject } from './helpers/fake-project.ts'
import { startBun, startCli } from './helpers/process.ts'
import { gone, isUp, logOf, PRELOAD, servedSource, until, useStands } from './helpers/stands.ts'

/* Sources or migrations changed after the build or during it. */

const { env, createProject, startRun } = useStands('stale')

const LONG_LINGER = { lingerMs: 30_000 }
const SOURCE = 'server/api/items.get.ts'
const ORIGINAL = 'export default () => []\n'
const EDITED = 'export default () => [1]\n'
const MIGRATION = 'drizzle/0002_next/migration.sql'
const REBUILD = '• исходники или .output изменились — поднимаю стенд заново (.tmp/test-stack/server.log)'
const EDITING_TEST = `import { it } from 'bun:test'

it('правит исходник', () => Bun.write('${SOURCE}', 'export default () => [1]'))
`

async function append({ root, write }: FakeProject, file: string): Promise<void> {
  write(file, `${await Bun.file(join(root, file)).text()}// правка\n`)
}

describe('стенд прогонов', () => {
  it.each<[string, (project: FakeProject) => Promise<void> | void]>([
    ['исходника', ({ write }) => write(SOURCE, EDITED)],
    ['описания стенда — его `env` запекается в сборку —', (project) => append(project, 'test/stack.ts')],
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
    project.write(SOURCE, EDITED)

    const next = startRun(project, 'новый')
    await next.printed(`но на стенде идёт другой прогон (pid ${old.pid}) — жду его конца`)
    /* A wait that waits for nothing would have had time to rebuild here. */
    await delay(700)
    expect(project.count('builds')).toBe(1)

    /* Inside the run it is checked that the server under it stayed the same one until the end. */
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
    project.write(SOURCE, EDITED)
    /* Bun shows a worker's output only when the file finishes: files are what tell that both are waiting. The second
       freezes while the first accepts the new stand and, on waking up, finds its own run on it. */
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
    project.write(SOURCE, EDITED)
    const second = startRun(project, 'исправлен')
    expect(await second.finish()).toBe(0)
    expect(project.count('starts')).toBe(1)
  })

  it('.output пересобрали мимо стенда — новый прогон поднимает стенд заново', async () => {
    const project = await createProject('', LONG_LINGER)
    expect(await startRun(project, 'первый').finish()).toBe(0)
    await until('стенд поднят', () => logOf(project).includes('preview ready on'))
    expect(await startBun(project.root, ['--bun', 'nuxt', 'build']).exited).toBe(0)
    const second = startRun(project, 'второй')
    expect(await second.finish()).toBe(0)
    expect(second.output()).toContain(REBUILD)
    expect(project.count('builds')).toBe(3)
  })

  it('`.tmp` приехал с другой машины, где шли свои прогоны, — здешняя сборка остаётся годной', async () => {
    const [project, other] = [await createProject(), await createProject()]
    expect(await startRun(project, 'первый').finish()).toBe(0)
    expect(await startRun(other, 'тамошний').finish()).toBe(0)
    await gone(project)
    await gone(other)
    cpSync(join(other.root, '.tmp/test-stack'), join(project.root, '.tmp/test-stack'), { recursive: true })
    expect(await startRun(project, 'второй').finish()).toBe(0)
    expect(project.count('builds')).toBe(1)
  })
})

describe('правка во время сборки', () => {
  it('тесты идут на нынешних исходниках, а вернули как было — снова на прежних', async () => {
    const project = await createProject()
    project.hold('end')
    const first = startRun(project, 'первый')
    await until('сборка прочла исходник', () => project.count('reads') === 1)
    project.write(SOURCE, EDITED)
    project.hold('read')
    project.release('end')
    await first.printed('• исходники изменились — стенд собирают заново, тесты пойдут на нынешних')
    project.release('read')
    await first.started()
    expect(await servedSource(project)).toBe(EDITED)
    expect(project.count('builds')).toBe(2)
    expect(await first.finish()).toBe(0)

    project.write(SOURCE, ORIGINAL)
    const second = startRun(project, 'второй')
    await second.started()
    expect(await servedSource(project)).toBe(ORIGINAL)
    expect(await second.finish()).toBe(0)
  })

  it('исходник сломали и вернули, пока шла сборка, — сломанным он в стенде не останется', async () => {
    const project = await createProject()
    project.hold('read')
    project.hold('end')
    const run = startRun(project, 'один')
    await until('сборка началась', () => project.count('builds') === 1)
    project.write(SOURCE, EDITED)
    project.release('read')
    await until('сборка прочла исходник', () => project.count('reads') === 1)
    project.write(SOURCE, ORIGINAL)
    project.release('end')
    await run.started()
    expect(await servedSource(project)).toBe(ORIGINAL)
    expect(await run.finish()).toBe(0)
  })

  it('сборка упала на недописанной правке, а её тем временем дописали, — это не отказ', async () => {
    const project = await createProject()
    project.write(SOURCE, 'ошибка\n')
    project.hold('end')
    const run = startRun(project, 'один')
    await until('сборка прочла исходник', () => project.count('reads') === 1)
    project.write(SOURCE, EDITED)
    project.release('end')
    expect(await run.finish()).toBe(0)
    expect(project.count('builds')).toBe(2)
  })

  it('правят без остановки — после третьей сборки отказ, и файл в нём назван', async () => {
    const project = await createProject()
    project.write('.tmp/build-edits', '')
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain(`во время сборки изменились: ${SOURCE}`)
    expect(project.count('builds')).toBe(3)
  })

  it('изменилось описание стенда, а прогон его уже прочёл, — отказ со словами; новый стенд достаётся следующему', async () => {
    const project = await createProject()
    project.hold('end')
    const run = startRun(project, 'один')
    await until('сборка прочла исходник', () => project.count('reads') === 1)
    await append(project, 'test/stack.ts')
    project.hold('read')
    project.release('end')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('test/stack.ts изменился, а прогон прочёл прежний: запустите его ещё раз')
    project.release('read')
    expect(await startRun(project, 'следующий').finish()).toBe(0)
    expect(project.count('builds')).toBe(2)
  })

  it('описание стенда изменилось, пока прогон ждал конца соседа, — отказ сразу, а не тесты с прежним', async () => {
    const project = await createProject()
    const old = startRun(project, 'прежний')
    await old.started()
    project.write(SOURCE, EDITED)
    const next = startRun(project, 'новый')
    await next.printed('жду его конца')
    await append(project, 'test/stack.ts')
    expect(await old.finish()).toBe(0)
    expect(await next.exited).toBe(1)
    expect(next.output()).toContain('test/stack.ts изменился, а прогон прочёл прежний: запустите его ещё раз')
    expect(project.count('builds')).toBe(1)
  })

  it('второй прогон застал сборку прежних исходников — её бросают, и нынешние достаются обоим', async () => {
    const project = await createProject()
    project.write('.tmp/build-ms', '60000')
    const first = startRun(project, 'первый')
    await until('сборка началась', () => project.count('builds') === 1)
    project.write('.tmp/build-ms', '0')
    project.write(SOURCE, EDITED)
    const second = startRun(project, 'второй')
    expect(await second.started()).toBe(await first.started())
    expect(await servedSource(project)).toBe(EDITED)
    expect(await first.finish()).toBe(0)
    expect(await second.finish()).toBe(0)
    expect([project.count('builds'), project.count('starts')]).toEqual([2, 1])
  })

  it('стенд поднимали руками — он встаёт, но прогоны на него не идут, даже если исходник вернули', async () => {
    const project = await createProject()
    project.hold('read')
    const manual = startCli(project.root, ['test:server'], env)
    await until('сборка началась', () => project.count('builds') === 1)
    project.write(SOURCE, EDITED)
    project.release('read')
    await manual.printed('preview ready')
    expect(manual.output()).toContain(`во время сборки изменились: ${SOURCE}`)

    project.write(SOURCE, ORIGINAL)
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('Стенд поднят руками, а исходники или .output изменились')
  })
})

describe('миграции изменились', () => {
  it.each<[string, (project: FakeProject) => Promise<void> | void]>([
    ['новая миграция', ({ write }) => write(MIGRATION, 'select 2;\n')],
    ['правка мигратора', (project) => append(project, 'scripts/migrate.ts')],
  ])('%s между прогонами — накат и новый сервер, а сборка прежняя', async (_name, edit) => {
    const project = await createProject('', LONG_LINGER)
    expect(await startRun(project, 'первый').finish()).toBe(0)
    await edit(project)
    const second = startRun(project, 'второй')
    expect(await second.finish()).toBe(0)
    expect(second.output()).toContain('• миграции изменились — поднимаю стенд заново (.tmp/test-stack/server.log)')
    expect([project.count('builds'), project.count('migrations'), project.count('starts')]).toEqual([1, 2, 2])
  })

  it('во время сборки — накатываются сразу, и второй прогон стенда не перезапускает', async () => {
    const project = await createProject()
    project.hold('end')
    const first = startRun(project, 'первый')
    await until('сборка началась', () => project.count('reads') === 1)
    project.write(MIGRATION, 'select 2;\n')
    project.release('end')
    await first.started()
    expect(await startRun(project, 'второй').finish()).toBe(0)
    expect(await first.finish()).toBe(0)
    expect([project.count('migrations'), project.count('starts')]).toEqual([1, 1])
  })

  it('стенд поднят руками — отказ со словами', async () => {
    const project = await createProject()
    await startCli(project.root, ['test:server'], env).printed('preview ready')
    project.write(MIGRATION, 'select 2;\n')
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('Стенд поднят руками, а миграции изменились')
  })
})

describe('стенд, поднятый руками', () => {
  it('отказ со словами, что делать, а сам стенд цел', async () => {
    const project = await createProject()
    const manual = startCli(project.root, ['test:server'], env)
    await manual.printed('preview ready')
    project.write(SOURCE, EDITED)

    const run = startRun(project, 'один', ['--isolate'], ['./test/run.test.ts', './test/second.test.ts'])
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('2 fail')
    expect(run.output()).toContain('Стенд поднят руками, а исходники или .output изменились')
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
