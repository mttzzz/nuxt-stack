import { describe, expect, it } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { environOf, isPreview, processesOf } from '../../src/test/stack/processes.ts'
import type { FakeProject } from './helpers/fake-project.ts'
import { runCli, startBun, startCli } from './helpers/process.ts'
import { gone, isUp, until, useStands } from './helpers/stands.ts'

/* Прогон, держатель или сборка умирают посреди дела: ничего не остаётся жить и ничего не остаётся сломанным. */

const { env, createProject, startRun, startRunner } = useStands('interrupt')

const LINGER = { lingerMs: 300 }
const LONG_LINGER = { lingerMs: 30_000 }

/** Гасит процесс, который держит стенд, — `nuxt-stack test:server`, поднятый прогоном или руками. */
async function killHolder({ root }: FakeProject, signal: NodeJS.Signals): Promise<void> {
  const holders = () => processesOf(root).filter(({ argv }) => argv.includes('test:server'))
  const holder = holders().find(({ argv }) => argv[0]?.endsWith('bun'))
  if (holder === undefined) throw new Error('держателя нет')
  process.kill(holder.pid, signal)
  await until('держатель умер', () => holders().length === 0)
}

describe('прогон прерван', () => {
  describe.each(['SIGINT', 'SIGTERM', 'SIGKILL'] as const)('%s', (signal) => {
    it('посреди тестов', async () => {
      const project = await createProject('', LINGER)
      const run = startRun(project, 'один')
      await run.started()
      run.kill(signal)
      await run.exited
      await gone(project)
    })

    it('посреди сборки', async () => {
      const project = await createProject('', LINGER)
      project.write('.tmp/build-ms', '60000')
      const run = startRun(project, 'один', ['--parallel=2'], ['./test/run.test.ts', './test/second.test.ts'])
      await until('сборка началась', () => project.count('builds') === 1)
      run.kill(signal)
      await run.exited
      await gone(project)
    })
  })

  it('посреди миграций', async () => {
    const project = await createProject('', LINGER)
    project.write('scripts/migrate.ts', "await Bun.write('.tmp/migrating', '')\nawait Bun.sleep(60_000)\n")
    const run = startRun(project, 'один')
    await until('миграции начались', () => Bun.file(join(project.root, '.tmp/migrating')).exists())
    run.kill('SIGKILL')
    await gone(project)
  })

  it('сервер глух к SIGTERM — гаснет силой', async () => {
    const project = await createProject("env: () => ({ DEAF: '1' }),", LINGER)
    expect(await startRun(project, 'один').finish()).toBe(0)
    await gone(project)
  })

  it('пока его сборки ждёт второй — второй её и получает', async () => {
    const project = await createProject('', LINGER)
    project.write('.tmp/build-ms', '2000')
    const first = startRun(project, 'первый')
    await until('сборка началась', () => project.count('builds') === 1)
    const second = startRun(project, 'второй')
    await second.printed('• стенд уже поднимают — жду (.tmp/test-stack/server.log)')
    first.kill('SIGKILL')
    expect(await second.finish()).toBe(0)
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  })

  it('вместе со своим lane exec — сторож дорожки гасит всё, что с его меткой, а у соседа стенд остаётся', async () => {
    const project = await createProject('', LINGER)
    const first = startRun(project, 'первый', [], undefined, { LANE_EXEC_ID: '1' })
    await first.started()
    const second = startRun(project, 'второй', [], undefined, { LANE_EXEC_ID: '2' })
    await second.started()
    for (const { pid } of processesOf(project.root)) {
      if (environOf(pid).LANE_EXEC_ID === '1') process.kill(pid, 'SIGTERM')
    }
    await first.exited
    await delay(700)
    expect(await second.finish()).toBe(0)
    await gone(project)
  })

  it('зомби — не прогон: родитель его ещё не похоронил, а стенд уже гаснет', async () => {
    const project = await createProject('', LINGER)
    const script = 'bun test --preload ./test/preload.ts --timeout 60000 ./test/run.test.ts & exec sleep 30'
    const parent = startRunner(project, 'один', 'sh', ['-c', script])
    await parent.started()
    void parent.finish()
    await until('сервер погас', async () => !(await isUp(project)))
    parent.kill('SIGKILL')
  })
})

describe('прерванная сборка', () => {
  it('не сходит за готовую, даже если исходники вернули', async () => {
    const project = await createProject()
    expect(await startRun(project, 'первый').finish()).toBe(0)
    await gone(project)
    const source = await Bun.file(join(project.root, 'server/api/items.get.ts')).text()

    project.write('server/api/items.get.ts', 'export default () => [1]\n')
    project.write('.tmp/build-ms', '60000')
    const interrupted = startRun(project, 'прерван')
    await until('вторая сборка началась', () => project.count('builds') === 2)
    interrupted.kill('SIGKILL')
    await gone(project)

    project.write('server/api/items.get.ts', source)
    project.write('.tmp/build-ms', '0')
    expect(await startRun(project, 'третий').finish()).toBe(0)
    expect(project.count('builds')).toBe(3)
  })

  it.each([
    ['поднятого прогоном', 'SIGKILL'],
    ['поднятого руками', 'SIGKILL'],
    ['поднятого руками', 'SIGTERM'],
  ] as const)('брошенная — держателя, %s, убил %s — не дописывает .output под новой', async (kind, signal) => {
    const project = await createProject()
    project.write('.tmp/build-ms', '60000')
    const first = kind === 'поднятого прогоном' ? startRun(project, 'один') : undefined
    if (first === undefined) startCli(project.root, ['test:server'], env)
    await until('сборка началась', () => project.count('builds') === 1)
    await killHolder(project, signal)

    project.write('.tmp/build-ms', '0')
    expect(await startRun(project, 'следующий').finish()).toBe(0)
    /* Прогон погибшего держателя либо упал, либо успел перейти на новый стенд и держит его. */
    await first?.finish()
    await gone(project)
    expect(project.count('builds')).toBe(2)
  })

  it('начатую человеком стенд не трогает', async () => {
    const project = await createProject()
    project.write('.tmp/build-ms', '60000')
    const own = startBun(project.root, ['--bun', 'nuxt', 'build'])
    await until('сборка началась', () => project.count('builds') === 1)
    await runCli(project.root, ['test:down'], env)
    expect(processesOf(project.root).length).toBeGreaterThan(0)
    own.kill('SIGKILL')
  })
})

describe('test:down', () => {
  it('гасит стенд прогонов посреди тестов; тот же прогон второй раз его не поднимает, а говорит, что случилось', async () => {
    const project = await createProject('', LONG_LINGER)
    const down = `import { it } from 'bun:test'\n\nit('гасит стенд', async () => {\n  await Bun.write('.tmp/up', '')\n  while (!(await Bun.file('.tmp/down').exists())) await Bun.sleep(20)\n})\n`
    project.write('test/down.test.ts', down)
    const run = startRun(project, 'один', ['--isolate'], ['./test/down.test.ts', './test/run.test.ts'])
    await until('прогон идёт', () => Bun.file(join(project.root, '.tmp/up')).exists(), 60_000)

    const { code, output } = await runCli(project.root, ['test:down'], env)
    expect([code, output.trim()]).toEqual([0, '[test:down] сервер тестов и браузеры сняты'])
    expect(await isUp(project)).toBe(false)

    project.write('.tmp/down', '')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('Стенд не поднялся или погас. Конец .tmp/test-stack/server.log:')
    expect(run.output()).toContain('получен SIGTERM — гашу стенд')
    expect(project.count('starts')).toBe(1)
    await gone(project)
  })

  it('гасит его и посреди сборки: прогон не ждёт того, чего не будет', async () => {
    const project = await createProject('', LONG_LINGER)
    project.write('.tmp/build-ms', '60000')
    const run = startRun(project, 'один')
    await until('сборка началась', () => project.count('builds') === 1)
    await runCli(project.root, ['test:down'], env)
    expect(await run.exited).toBe(1)
    await gone(project)
  })

  it('стенд, поднятый руками, посреди сборки гасит вместе со сборкой', async () => {
    const project = await createProject()
    project.write('.tmp/build-ms', '60000')
    startCli(project.root, ['test:server'], env)
    await until('сборка началась', () => project.count('builds') === 1)
    await runCli(project.root, ['test:down'], env)
    await gone(project)
  })
})

describe('держателя убили, а сервер остался', () => {
  it.each([
    ['стенд поднял прогон', true],
    ['стенд подняли руками', false],
  ])('%s — следующий прогон гасит сироту и поднимает свой', async (_name, isHeld) => {
    const project = await createProject('', LONG_LINGER)
    if (isHeld) await startRun(project, 'первый').finish()
    else await startCli(project.root, ['test:server'], env).printed('preview ready')
    const orphan = processesOf(project.root).find(({ argv }) => isPreview(argv))
    await killHolder(project, 'SIGKILL')
    expect(await isUp(project)).toBe(true)

    const run = startRun(project, 'второй')
    await run.started()
    expect(run.output()).toContain('• процесс, державший стенд, погиб — поднимаю стенд заново')
    const servers = processesOf(project.root).filter(({ argv }) => isPreview(argv))
    expect(servers.map(({ pid }) => pid)).not.toContain(orphan?.pid)
    expect(await run.finish()).toBe(0)
    /* Сборка сироты годится: заново только сервер. */
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 2])
  })

  it('порта сервер ещё не занял — гаснет и он', async () => {
    const project = await createProject()
    project.write('.tmp/not-listening', '')
    startRun(project, 'первый')
    await until('сервер запущен', () => project.count('starts') === 1)
    await killHolder(project, 'SIGKILL')

    const next = startRun(project, 'второй')
    await until('запущен новый', () => project.count('starts') === 2)
    expect(processesOf(project.root).filter(({ argv }) => isPreview(argv))).toHaveLength(1)
    rmSync(join(project.root, '.tmp/not-listening'))
    expect(await next.finish()).toBe(0)
  })

  it('на сироте ещё идёт прогон — новый ждёт его конца', async () => {
    const project = await createProject()
    const old = startRun(project, 'прежний')
    await old.started()
    await killHolder(project, 'SIGKILL')
    const next = startRun(project, 'новый')
    await next.printed(`(pid ${old.pid}) — жду его конца`)
    expect(await old.finish()).toBe(0)
    expect(await next.finish()).toBe(0)
  })

  it('на порту сервер не этого чекаута — отказ, и он цел', async () => {
    const project = await createProject()
    const stranger = Bun.serve({ port: project.port, hostname: '127.0.0.1', fetch: () => new Response('<html>') })
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('на порту чужой сервер')
    expect(run.output()).not.toContain('•')
    expect(await isUp(project)).toBe(true)
    await stranger.stop(true)
  })
})
