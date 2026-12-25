import { describe, expect, it } from 'bun:test'
import { readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { identify } from '../../src/test/stack/processes.ts'
import { freePort, startBun, startCli } from './helpers/process.ts'
import { gone, isUp, logOf, until, useStands } from './helpers/stands.ts'

/* A run starts the stand itself: a real `bun test` with a preload that waits for `assertReady()`. */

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
    /* The holder has time to notice that there are no runs. */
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
    /* Its own process group, like a command in a terminal. */
    const shell = startRunner(project, 'один', 'setsid', ['sh', '-c', script])
    expect(await shell.exited).toBe(0)
    expect(shell.output()).toContain('жива')
    await gone(project)
  })

  it('гаснет, не задев сервер той же сборки, который человек запустил на другом порту', async () => {
    const project = await createProject('', { lingerMs: 300 })
    expect(await startRun(project, 'первый').finish()).toBe(0)
    await gone(project)

    const own = { ...project, port: await freePort() }
    startBun(project.root, ['.output/server/index.mjs'], { PORT: String(own.port) })
    await until('свой сервер поднят', () => isUp(own))
    expect(await startRun(project, 'второй').finish()).toBe(0)
    await until('стенд погас', async () => !(await isUp(project)))
    expect(await isUp(own)).toBe(true)
  })

  it('Redis проснулся позже прогона — прогон его дожидается, а потом собирает', async () => {
    const project = await createProject()
    const port = await freePort()
    const run = startRun(project, 'один', [], undefined, {
      HOSTSTACK_REDIS_HOST: '127.0.0.1',
      HOSTSTACK_REDIS_PORT: String(port),
    })
    await run.printed(`• жду: Redis не отвечает на 127.0.0.1:${port}`)
    expect(project.count('builds')).toBe(0)
    const redis = createServer().listen(port, '127.0.0.1')
    expect(await run.finish()).toBe(0)
    redis.close()
  })

  it('вне дорожки Redis не нужен: у проекта его может не быть', async () => {
    const project = await createProject()
    const outside = { HOSTSTACK_REDIS_HOST: undefined, HOSTSTACK_REDIS_PORT: '1' }
    expect(await startRun(project, 'один', [], undefined, outside).finish()).toBe(0)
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
    await run.printed('• жду: сосед не готов')
    expect(await isUp(project)).toBe(true)
    project.write('.tmp/neighbour', '')
    expect(await run.finish()).toBe(0)
  })

  it('кого из соседей нет, говорит ещё во время сборки; без сервера проверка вправе и упасть, и не ответить', async () => {
    const checks = [
      "async () => 'сосед не готов'",
      "async () => { throw new Error('сервера нет') }",
      '() => new Promise(() => {})',
    ]
    const project = await createProject(`readiness: [${checks.join(', ')}],`, { answerMs: 300 })
    project.write('.tmp/build-ms', '60000')
    await startRun(project, 'один').printed('• пока не готовы: сосед не готов\n')
    expect(project.count('starts')).toBe(0)
  })

  it('соседа, который так и не поднялся, прогон ждёт один раз, а не в каждом файле', async () => {
    const project = await createProject("readiness: [async () => 'сосед не готов'],", { neighboursMs: 1_500 })
    const run = startRun(project, 'один', ['--isolate'], ['./test/run.test.ts', './test/second.test.ts'])
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('2 fail')
    expect(marks(run.output())).toEqual([
      '• стенда нет — поднимаю (.tmp/test-stack/server.log)',
      '• пока не готовы: сосед не готов',
      '• жду: сосед не готов',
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
    /* There is no one else here to remove the records of past runs. */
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

  it('сразу после прогона и правки — прежний стенд ничей, и ждать, пока он погаснет, незачем', async () => {
    const project = await createProject('', LONG_LINGER)
    expect(await startRun(project, 'один').finish()).toBe(0)
    project.write('server/api/items.get.ts', 'export default () => [1]\n')
    const manual = startCli(project.root, ['test:server'], env)
    await manual.printed('preview ready')
    expect(project.count('builds')).toBe(2)
    manual.kill('SIGINT')
    expect(await manual.exited).toBe(0)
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
    expect([project.count('builds'), project.count('migrations'), project.count('starts')]).toEqual([1, 1, 1])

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
    /* The log is printed once, not in every file. */
    expect(failed.output().split('nuxt build упал с кодом 3')).toHaveLength(2)
    expect(failed.output()).toContain('[test:server] код выхода 1')
    expect(failed.output()).toContain('причина — в первой ошибке прогона и в .tmp/test-stack/server.log')
    expect(failed.output()).not.toContain('не отвечает')
    expect(project.count('builds')).toBe(1)

    project.write('.env.test', good)
    expect(await startRun(project, 'исправлен').finish()).toBe(0)
  })

  it('сломанной сборки ждали двое — ошибка у обоих одна, и второй раз её не собирают', async () => {
    const project = await createProject()
    project.write('server/api/items.get.ts', 'ошибка\n')
    project.hold('end')
    const first = startRun(project, 'первый')
    await until('сборка началась', () => project.count('builds') === 1)
    const second = startRun(project, 'второй')
    await second.printed('• стенд уже поднимают — жду')
    project.release('end')
    for (const run of [first, second]) {
      expect(await run.exited).toBe(1)
      expect(run.output()).toContain('nuxt build упал с кодом 3')
    }
    expect(project.count('builds')).toBe(1)
  })

  it('нет Postgres и Redis — названы оба, сборка не начинается, и ждёт их прогон один раз, а не в каждом файле', async () => {
    const project = await createProject('', { servicesMs: 1_500, answerMs: 500 })
    const silent = await freePort()
    /* The connection queue is full and no one drains it: the kernel ignores new ones, and there is no response at all. */
    const mute = `const address = { hostname: '127.0.0.1', port: ${silent}, socket: { data() {} } }
Bun.listen(address)
for (let i = 0; i < 600; i++) void Bun.connect(address)
console.log('порт молчит')
Bun.sleepSync(60_000)
`
    project.write('mute.ts', mute)
    await startBun(project.root, ['mute.ts']).printed('порт молчит')

    const files = ['./test/run.test.ts', './test/second.test.ts']
    const run = startRun(project, 'один', ['--isolate'], files, {
      HOSTSTACK_DB_HOST: '127.0.0.1',
      HOSTSTACK_DB_PORT: String(silent),
      HOSTSTACK_REDIS_HOST: '127.0.0.1',
      HOSTSTACK_REDIS_PORT: '1',
    })
    expect(await run.exited).toBe(1)
    const problems = [`Postgres не отвечает на 127.0.0.1:${silent}`, 'Redis не отвечает на 127.0.0.1:1']
    expect(marks(run.output())).toEqual([`• жду: ${problems.join('; ')}`])
    expect(run.output()).toContain(`error: ${problems.join('\n')}`)
    expect(run.output()).toContain('2 fail')
    expect(project.count('builds')).toBe(0)
  })

  it('прогон, оставшийся без стенда, чужого не держит', async () => {
    const project = await createProject('', { lingerMs: 300, servicesMs: 0 })
    const refused = `import { it } from 'bun:test'

import stack from './stack.ts'

it('идёт и без стенда', async () => {
  await stack.assertReady().catch((error) => Bun.write('.tmp/refused', error.message))
  await Bun.sleep(60_000)
})
`
    project.write('test/refused.test.ts', refused)
    startBun(project.root, ['test', '--timeout', '60000', './test/refused.test.ts'], {
      ...env,
      HOSTSTACK_DB_HOST: '127.0.0.1',
      HOSTSTACK_DB_PORT: '1',
    })
    await until('отказано', () => Bun.file(join(project.root, '.tmp/refused')).exists())

    expect(await startRun(project, 'второй').finish()).toBe(0)
    await until('стенд погас', async () => !(await isUp(project)))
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
