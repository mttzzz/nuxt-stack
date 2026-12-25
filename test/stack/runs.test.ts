import { describe, expect, it } from 'bun:test'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { identify } from '../../src/test/stack/processes.ts'
import { startCli } from './helpers/process.ts'
import { gone, isUp, logOf, until, useStands } from './helpers/stands.ts'

/* Прогон поднимает стенд сам: настоящий `bun test` с прелоадом, который ждёт `assertReady()`. */

const { env, createProject, startRun, startRunner } = useStands('runs')

const LONG_LINGER = { lingerMs: 30_000 }
const marks = (output: string): string[] => output.split('\n').filter((line) => line.startsWith('•'))

describe('стенд, который поднял прогон', () => {
  it('поднят одной строкой в stderr, а после прогона от него ничего не остаётся', async () => {
    const project = await createProject()
    const run = startRun(project, 'один')
    await run.started()
    expect(marks(run.output())).toEqual(['• стенда нет — поднимаю (.tmp/test-stack/server.log)'])

    expect(await run.finish()).toBe(0)
    await gone(project)
    expect(logOf(project)).toContain(`preview ready on :${project.port}`)
  })

  it('достаётся следующему прогону, если тот начался вскоре', async () => {
    const project = await createProject('', LONG_LINGER)
    expect(await startRun(project, 'первый').finish()).toBe(0)
    /* Держатель успевает заметить, что прогонов нет. */
    await delay(700)
    const second = startRun(project, 'второй')
    expect(await second.finish()).toBe(0)
    expect(marks(second.output())).toEqual([])
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  })

  it('один на два прогона сразу: одна сборка, один сервер, и первый закончивший не отнимает его у второго', async () => {
    const project = await createProject('', { lingerMs: 300 })
    project.write('.tmp/build-ms', '800')
    const [first, second] = [startRun(project, 'первый'), startRun(project, 'второй')]
    expect(await first.started()).toBe(await second.started())

    expect(await first.finish()).toBe(0)
    await delay(900)
    expect(await isUp(project)).toBe(true)
    expect(await second.finish()).toBe(0)
    await gone(project)
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  })

  it('получает окружение, с которым прогон запустили, а не то, что переписал прелоад', async () => {
    const project = await createProject()
    project.write(
      'test/preload.ts',
      "import stack from './stack.ts'\n\nprocess.env.NUXT_KEPT = 'из прелоада'\nawait stack.assertReady()\n",
    )
    const run = startRun(project, 'один')
    await run.started()
    expect(project.readJson('.output/build-env.json')).toMatchObject({ NUXT_KEPT: 'real', NUXT_SECRET: 'dummy' })
  })

  it('гаснет, не задев оболочку, из которой запустили прогон', async () => {
    const project = await createProject('', { lingerMs: 300 })
    const script =
      'bun test --preload ./test/preload.ts ./test/second.test.ts; while [ -n "$(ls .tmp/test-stack/runs)" ]; do sleep 0.1; done; sleep 1; echo жива'
    /* Своя группа процессов — как у команды в терминале. */
    const shell = startRunner(project, 'один', 'setsid', ['sh', '-c', script])
    expect(await shell.exited).toBe(0)
    expect(shell.output()).toContain('жива')
    await gone(project)
  })

  it('перестал быть готовым — новый прогон ждёт недолго и называет ответ сервера', async () => {
    const project = await createProject('', { ...LONG_LINGER, startMs: 1_000 })
    expect(await startRun(project, 'первый').finish()).toBe(0)
    await until('стенд поднят', () => logOf(project).includes('preview ready on'))
    project.write('.tmp/unhealthy', '')
    const second = startRun(project, 'второй')
    expect(await second.exited).toBe(1)
    expect(second.output()).toContain('/api/health/ready: 503 {"status":"базы нет"}')
    expect(project.count('starts')).toBe(1)
  })

  it('соседей, готовых только после подъёма, прогон дожидается', async () => {
    const project = await createProject(
      "readiness: [async () => ((await Bun.file('.tmp/neighbour').exists()) ? undefined : 'сосед не готов')],",
    )
    const run = startRun(project, 'один')
    await run.printed('сосед не готов')
    expect(await isUp(project)).toBe(true)
    project.write('.tmp/neighbour', '')
    expect(await run.finish()).toBe(0)
  })

  it('соседа, который так и не поднялся, прогон ждёт один раз, а не в каждом файле', async () => {
    const project = await createProject("readiness: [async () => 'сосед не готов'],", { neighboursMs: 1_500 })
    const run = startRun(project, 'один', ['--isolate'], ['./test/run.test.ts', './test/second.test.ts'])
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('2 fail')
    expect(marks(run.output())).toEqual([
      '• стенда нет — поднимаю (.tmp/test-stack/server.log)',
      '• стенд стоит, жду соседей: сосед не готов',
    ])
  })
})

describe('стенд, поднятый руками', () => {
  it('прогон берёт как есть и оставляет стоять', async () => {
    const project = await createProject('', { lingerMs: 300 })
    const manual = startCli(project.root, ['test:server'], env)
    await manual.printed('preview ready')

    expect(await startRun(project, 'первый').finish()).toBe(0)
    const second = startRun(project, 'второй')
    await second.started()
    /* Записи прошлых прогонов здесь убрать больше некому. */
    expect(readdirSync(join(project.root, '.tmp/test-stack/runs'))).toEqual([`${identify(second.pid)}.manual`])
    expect(await second.finish()).toBe(0)
    expect(marks(second.output())).toEqual([])
    await delay(900)
    expect(await isUp(project)).toBe(true)
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])

    manual.kill('SIGINT')
    expect(await manual.exited).toBe(0)
  })

  it('не готов сосед — отказ сразу, как и раньше', async () => {
    const project = await createProject("readiness: [async () => 'сосед не готов'],")
    await startCli(project.root, ['test:server'], env).printed('preview ready')
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('сосед не готов')
  })

  it('ещё собирается — прогон ждёт его, а не собирает рядом', async () => {
    const project = await createProject()
    project.write('.tmp/build-ms', '1500')
    const manual = startCli(project.root, ['test:server'], env)
    await until('сборка началась', () => project.count('builds') === 1)
    const run = startRun(project, 'один')
    expect(await run.finish()).toBe(0)
    expect(manual.output()).toContain('preview ready')
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  })

  it('поверх стенда прогона — остаётся стоять, пока его не погасят', async () => {
    const project = await createProject('', { lingerMs: 300 })
    project.write('.tmp/build-ms', '800')
    const run = startRun(project, 'один')
    await until('сборка началась', () => project.count('builds') === 1)
    const manual = startCli(project.root, ['test:server'], env)
    await manual.printed('preview ready')
    expect(await run.finish()).toBe(0)
    await delay(900)
    expect(await isUp(project)).toBe(true)
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])

    manual.kill('SIGINT')
    await gone(project)
  })
})

describe('стенд не поднялся', () => {
  it('в ошибке — код и конец журнала; второй файл прогона не собирает заново, а следующий прогон поднимает исправленное', async () => {
    const project = await createProject()
    const good = await Bun.file(join(project.root, '.env.test')).text()
    project.write('.env.test', `${good}BREAK_BUILD=1\n`)

    const failed = startRun(project, 'сломан', ['--isolate'], ['./test/run.test.ts', './test/second.test.ts'])
    expect(await failed.exited).toBe(1)
    expect(failed.output()).toContain('nuxt build упал с кодом 3')
    expect(failed.output()).toContain('[test:server] код выхода 1')
    expect(failed.output()).not.toContain('не отвечает')
    expect(project.count('builds')).toBe(1)

    project.write('.env.test', good)
    expect(await startRun(project, 'исправлен').finish()).toBe(0)
  })

  it.each([
    ['миграции', '', ['scripts/migrate.ts', 'process.exit(5)\n'], 'bun scripts/migrate.ts упал с кодом 5'],
    ['prepare', "prepare: async () => { throw new Error('очередей нет') },", undefined, 'очередей нет'],
    ['сервер', "env: () => ({ CRASH: '1' }),", undefined, '[test:server] код выхода 7'],
  ] as const)('упало другое: %s — причина в ошибке прогона', async (_name, options, file, reason) => {
    const project = await createProject(options)
    if (file !== undefined) project.write(...file)
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain(reason)
  })

  it('журнал длинный — в ошибке только его конец', async () => {
    const project = await createProject()
    project.write(
      'scripts/migrate.ts',
      "for (let i = 1; i <= 90; i++) console.log('строка ' + i + ' мигратора')\nprocess.exit(5)\n",
    )
    const run = startRun(project, 'один')
    await run.exited
    expect(run.output()).toContain('строка 90 мигратора')
    expect(run.output()).not.toContain('строка 40 мигратора')
  })

  it('нет test/stack.ts, который держатель читает по умолчанию, — он и назван', async () => {
    const project = await createProject()
    project.write('test/other-stack.ts', await Bun.file(join(project.root, 'test/stack.ts')).text())
    project.write('test/preload.ts', "import stack from './other-stack.ts'\n\nawait stack.assertReady()\n")
    rmSync(join(project.root, 'test/stack.ts'))
    const run = startRun(project, 'один')
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('Нет test/stack.ts: опишите в нём стенд')
  })
})
