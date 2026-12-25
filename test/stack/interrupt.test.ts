import { describe, expect, it } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { environOf, isPreview, processesOf } from '../../src/test/stack/processes.ts'
import type { FakeProject } from './helpers/fake-project.ts'
import { runCli, startBun, startCli } from './helpers/process.ts'
import { gone, isUp, servedSource, until, useStands } from './helpers/stands.ts'

/* A run, the holder or the build dies midway: nothing is left alive and nothing is left broken. */

const { env, createProject, startRun, startRunner } = useStands('interrupt')

const LINGER = { lingerMs: 300 }
const LONG_LINGER = { lingerMs: 30_000 }
const SOURCE = 'server/api/items.get.ts'
const EDITED = 'export default () => [1]\n'

/** Stops the process that holds the stand: `nuxt-stack test:server`, started by a run or by hand. */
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

    it('посреди сборки — её стенд доделывает и гаснет, а следующему прогону она достаётся готовой', async () => {
      const project = await createProject('', LINGER)
      project.hold('read')
      const run = startRun(project, 'один', ['--parallel=2'], ['./test/run.test.ts', './test/second.test.ts'])
      await until('сборка началась', () => project.count('builds') === 1)
      run.kill(signal)
      await run.exited
      /* A stand that waits for runs even in the middle of a build would have had time to shut down here. */
      await delay(1_000)
      project.release('read')
      await gone(project)
      expect(await startRun(project, 'следующий').finish()).toBe(0)
      expect(project.count('builds')).toBe(1)
    })
  })

  it('посреди сборки, а исходники изменились — собирать заново без прогонов некому', async () => {
    const project = await createProject('', LINGER)
    project.hold('read')
    const run = startRun(project, 'один')
    await until('сборка началась', () => project.count('builds') === 1)
    run.kill('SIGKILL')
    await run.exited
    project.write(SOURCE, EDITED)
    project.release('read')
    await gone(project)
    expect(project.count('builds')).toBe(1)
  })

  it('посреди сборки, которой ждёт второй, а исходники изменились — второй поднимает стенд сам', async () => {
    const project = await createProject('', LINGER)
    project.hold('read')
    const first = startRun(project, 'первый')
    await until('сборка началась', () => project.count('builds') === 1)
    const second = startRun(project, 'второй')
    await second.printed('• стенд уже поднимают — жду')
    first.kill('SIGKILL')
    await first.exited
    project.write(SOURCE, EDITED)
    project.release('read')
    await second.started()
    expect(await servedSource(project)).toBe(EDITED)
    expect(await second.finish()).toBe(0)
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
    const source = await Bun.file(join(project.root, SOURCE)).text()

    project.write(SOURCE, EDITED)
    project.hold('end')
    startRun(project, 'прерван')
    await until('от прежней сборки ничего не осталось', () => project.count('reads') === 2)
    await runCli(project.root, ['test:down'], env)
    await gone(project)

    project.write(SOURCE, source)
    project.release('end')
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
    /* The run of the dead holder has either failed or managed to move to the new stand and is holding it. */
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
  it('the server dies before its holder hears the signal: the log names the reason all the same', async () => {
    const project = await createProject('', LONG_LINGER)
    const run = startRun(project, 'one')
    await run.started()
    for (const { argv, pid } of processesOf(project.root)) if (isPreview(argv)) process.kill(pid, 'SIGTERM')
    const log = Bun.file(join(project.root, '.tmp/test-stack/server.log'))
    await until('the reason is in the log', async () => (await log.text()).includes('получен SIGTERM — гашу стенд'))
    run.kill('SIGKILL')
    await gone(project)
  })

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
    /* The orphan's build is usable: only the server is started anew. */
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

  it.each<[string, (port: number) => { stop: (force: boolean) => unknown }]>([
    [
      'сервер не этого чекаута',
      (port) => Bun.serve({ port, hostname: '127.0.0.1', fetch: () => new Response('<html>') }),
    ],
    [
      'программа, которая HTTP не понимает и рвёт соединение',
      (port) => Bun.listen({ port, hostname: '127.0.0.1', socket: { data: (socket) => void socket.end() } }),
    ],
  ])('на порту %s — отказ с её номером ещё до сборки', async (_name, listen) => {
    const project = await createProject()
    const stranger = listen(project.port)
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain(`Порт ${project.port} занят чужим процессом: pid ${process.pid}, `)
    expect(run.output()).not.toContain('•')
    expect(project.count('builds')).toBe(0)
    await stranger.stop(true)
  })
})
