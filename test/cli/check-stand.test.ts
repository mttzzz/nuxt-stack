import { expect, it, setDefaultTimeout } from 'bun:test'
import { spawnSync } from 'node:child_process'

import type { FakeProject } from '../stack/helpers/fake-project.ts'
import { startCli } from '../stack/helpers/process.ts'
import { gone, isUp, until, useStands } from '../stack/helpers/stands.ts'

/* `check --full` and the test stand: a real holder, server and Postgres; a program from test/stack replaces the build. */

setDefaultTimeout(300_000)

const { env, createProject } = useStands('check')
const SUITE = 'bun test --preload ./test/preload.ts --timeout 60000 ./test/second.test.ts'

async function createChecked(stackOptions = '', lingerMs = 300): Promise<FakeProject> {
  const project = await createProject(stackOptions, { lingerMs })
  const scripts = { lint: 'true', 'test:integration': SUITE, 'test:e2e': SUITE }
  project.write('package.json', JSON.stringify({ name: 'my-app', type: 'module', scripts }))
  project.write('.gitignore', '.tmp\n.output\nnode_modules\n')
  const author = ['-c', 'user.name=test', '-c', 'user.email=test@example.com']
  for (const args of [
    ['init', '-q'],
    ['add', '-A'],
    [...author, 'commit', '-qm', 'всё'],
  ]) {
    const { status, stderr } = spawnSync('git', args, { cwd: project.root, encoding: 'utf8' })
    if (status !== 0) throw new Error(stderr)
  }
  return project
}

const check = (project: FakeProject) =>
  startCli(project.root, ['check', '--full'], { ...env, LANE_SOURCE_COMMIT: undefined })

it('стенд один на все наборы и гаснет вслед за проверкой', async () => {
  const project = await createChecked()
  const running = check(project)
  expect([await running.exited, running.output()]).toEqual([0, expect.stringContaining('✓ test:server')])
  expect(running.output()).toContain('проверок 4, тестов 2, ')
  expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  await gone(project, 60_000)
})

it('a check right after another one begins on a server of its own, from the same build', async () => {
  const project = await createChecked('', 60_000)
  expect(await check(project).exited).toBe(0)
  expect(await isUp(project)).toBe(true)
  expect(await check(project).exited).toBe(0)
  expect([project.count('builds'), project.count('starts')]).toEqual([1, 2])
  expect(await startCli(project.root, ['test:down'], env).exited).toBe(0)
})

it('стенд не поднялся — наборы не начинаются, а причина видна', async () => {
  const project = await createChecked("env: () => ({ BREAK_BUILD: '1' }),")
  const running = check(project)
  expect(await running.exited).toBe(1)
  expect(running.output()).toContain('nuxt build упал с кодом 3')
  expect(running.output()).toContain('КРАСНО: test:server — проверок 2, не запускались test:integration и test:e2e, ')
  await gone(project, 60_000)
})

it('interrupted while the stand is being built: exits at once, the stand finishes the build and goes away', async () => {
  const project = await createChecked()
  project.hold('read')
  const running = check(project)
  await until('the build has begun', () => project.count('builds') === 1, 60_000)
  running.kill('SIGINT')
  expect(await running.exited).toBe(130)
  expect(running.output()).toEndWith('ПРЕРВАНО: итога нет\n')
  project.release('read')
  await gone(project, 60_000)
})

it('прервали посреди набора — стенда не остаётся', async () => {
  const project = await createChecked()
  project.write(
    'test/second.test.ts',
    "import { it } from 'bun:test'\n\nit('идёт', () => Bun.sleep(300_000), 300_000)\n",
  )
  const running = check(project)
  await running.printed('✓ test:server')
  await until('набор идёт', () => Bun.file(`${project.root}/.tmp/check/test-integration.log`).size > 0, 60_000)
  expect(await isUp(project)).toBe(true)
  running.kill('SIGTERM')
  expect(await running.exited).toBe(130)
  await gone(project, 60_000)
})
