import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { identify, processesOf } from '../../src/test/stack/processes.ts'
import type { FakeProject, Limits } from './helpers/fake-project.ts'
import { startBun, startProgram } from './helpers/process.ts'
import { gone, until, useStands } from './helpers/stands.ts'

/* What counts as a run for different runners: the main process, not its workers. */

const { createProject, startRun, startRunner } = useStands('runners')

const REPO = join(import.meta.dirname, '../..')
const PLAYWRIGHT = join(REPO, 'node_modules/@playwright/test/cli.js')
const registered = ({ root }: FakeProject): string[] => readdirSync(join(root, '.tmp/test-stack/runs'))
const NODE = Bun.which('node')

describe('bun test', () => {
  it('--parallel=2: два воркера, а прогон один — их родитель', async () => {
    const project = await createProject('', { lingerMs: 300 })
    const wait = (name: string) => `import { it } from 'bun:test'
import { existsSync } from 'node:fs'

it('идёт', async () => {
  await Bun.write('.tmp/in-${name}', String(process.pid))
  while (!existsSync('.tmp/out-${name}')) await Bun.sleep(20)
  await fetch('http://127.0.0.1:${project.port}/')
})
`
    project.write('test/a.test.ts', wait('a'))
    project.write('test/b.test.ts', wait('b'))
    const run = startRun(project, 'один', ['--parallel=2'], ['./test/a.test.ts', './test/b.test.ts'])
    const worker = async (name: string) => Number(await Bun.file(join(project.root, `.tmp/in-${name}`)).text())
    await until(
      'оба воркера заняты',
      async () => (await worker('a').catch(() => 0)) * (await worker('b').catch(() => 0)) > 0,
    )

    expect(await worker('a')).not.toBe(await worker('b'))
    expect(registered(project)).toEqual([`${identify(run.pid)}.held`])
    project.write('.tmp/out-a', '')
    project.write('.tmp/out-b', '')
    expect(await run.exited).toBe(0)
    await gone(project)
    expect(project.count('starts')).toBe(1)
  })

  it('--isolate гасит детей прошлого файла, а стенд переживает', async () => {
    const project = await createProject('', { lingerMs: 300 })
    const run = startRun(project, 'один', ['--isolate'], ['./test/second.test.ts', './test/run.test.ts'])
    expect(await run.finish()).toBe(0)
    expect(run.output()).toContain('2 pass')
    expect(project.count('starts')).toBe(1)
    await gone(project)
  })
})

describe('Playwright: globalSetup поднимает стенд, и гаснет он вместе с прогоном', () => {
  async function runSuite(command: string, args: readonly string[]): Promise<void> {
    const project = await createProject()
    symlinkSync(join(REPO, 'node_modules/@playwright'), join(project.root, 'node_modules/@playwright'))
    project.write(
      'playwright.config.ts',
      "export default { testDir: './test/e2e', globalSetup: './test/global-setup.ts', reporter: 'line' }\n",
    )
    /* No wrapper: Playwright calls the function without `this` and with its config as the argument. */
    project.write('test/global-setup.ts', "import stack from './stack.ts'\n\nexport default stack.assertReady\n")
    project.write(
      'test/e2e/stand.spec.ts',
      `import { existsSync, writeFileSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import stack from '../stack'

test('воркер — часть прогона: правка исходников его не останавливает', async () => {
  const response = await fetch(stack.host)
  writeFileSync('server/api/items.get.ts', 'export default () => [1]')
  await stack.assertReady()
  writeFileSync('.tmp/running-' + process.env.RUN, response.headers.get('x-app-build-id')!)
  await expect.poll(() => existsSync('.tmp/finish-' + process.env.RUN)).toBe(true)
})
`,
    )
    const run = startRunner(project, 'один', command, args)
    expect(await run.started()).toBeTruthy()
    expect(run.output()).toContain('• стенда нет — поднимаю (.tmp/test-stack/server.log)')
    expect(registered(project)).toEqual([`${identify(run.pid)}.held`])
    expect(await run.finish()).toBe(0)
    await gone(project)
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  }

  it('на Bun', () => runSuite(process.execPath, ['--bun', PLAYWRIGHT, 'test']))

  /* The package's CI intentionally has no Node. */
  it.skipIf(NODE === null)('на Node', () => runSuite(NODE!, [PLAYWRIGHT, 'test']))
})

describe('Playwright без globalSetup: стенд проверяет сам `standTest`', () => {
  /* Two files with two tests each, and each has its own `beforeAll`: without the stand none must start. */
  async function createSuite(options: string, limits?: Limits): Promise<FakeProject> {
    const project = await createProject(options, limits)
    symlinkSync(join(REPO, 'node_modules/@playwright'), join(project.root, 'node_modules/@playwright'))
    project.write(
      'playwright.config.ts',
      "export default { testDir: './test/e2e', reporter: 'list', timeout: 3_000 }\n",
    )
    project.write(
      'test/e2e/fixtures.ts',
      `import { test as base } from '@playwright/test'

import { standTest } from '${REPO}/src/test/e2e/index.ts'
import stack from '../stack'

export const test = standTest(base, { stack })
`,
    )
    for (const file of ['a', 'b']) {
      project.write(
        `test/e2e/${file}.spec.ts`,
        `import { appendFileSync } from 'node:fs'

import stack from '../stack'
import { test } from './fixtures'

test.beforeAll(() => fetch(stack.host))
for (const name of ['первый', 'второй']) test(name, () => appendFileSync('.tmp/tests', name + '\\n'))
`,
      )
    }
    return project
  }

  it('поднимает стенд дольше срока теста; прогон один, сколько бы ни было воркеров', async () => {
    const project = await createSuite('', { lingerMs: 300 })
    project.write('.tmp/build-ms', '4000')
    const run = startRunner(project, 'один', process.execPath, ['--bun', PLAYWRIGHT, 'test', '--workers=2'])
    await until('стенд принят', () => existsSync(join(project.root, '.tmp/test-stack/runs')))
    expect(registered(project)).toEqual([`${identify(run.pid)}.held`])
    expect(await run.exited).toBe(0)
    expect(run.output()).toContain('4 passed')
    await gone(project)
    expect([project.count('builds'), project.count('starts')]).toEqual([1, 1])
  })

  it.each([
    ['', []],
    [', и повторы этого не прячут', ['--retries=1']],
  ])('сосед не готов — падает один тест с его именем, остальные не начинаются%s', async (_name, flags) => {
    const project = await createSuite("readiness: [async () => 'почта не отвечает'],", { neighboursMs: 1_000 })
    const run = startRunner(project, 'один', process.execPath, ['--bun', PLAYWRIGHT, 'test', '--workers=1', ...flags])
    expect(await run.exited).not.toBe(0)
    expect(run.output()).toContain('Error: почта не отвечает')
    expect(run.output()).toMatch(/^ +1 failed$/mu)
    expect(run.output()).toMatch(/^ +3 did not run$/mu)
    expect(existsSync(join(project.root, '.tmp/tests'))).toBe(false)
  })

  it.each(['SIGTERM', 'SIGKILL'] as const)(
    'раннера убил %s, пока воркер грузил тест, — осиротевший воркер не прогон, и стенд за ним не остаётся',
    async (signal) => {
      const project = await createSuite('', { lingerMs: 300 })
      const spec = join(project.root, 'test/e2e/a.spec.ts')
      const loading = `if (process.env.TEST_WORKER_INDEX !== undefined) {
  appendFileSync('loading', '')
  Bun.sleepSync(1_500)
}
`
      await Bun.write(spec, `${await Bun.file(spec).text()}${loading}`)
      const run = startRunner(project, 'один', process.execPath, ['--bun', PLAYWRIGHT, 'test', '--workers=1'])
      await until('воркер грузит тест', () => existsSync(join(project.root, 'loading')))
      run.kill(signal)
      await run.exited
      await gone(project)
    },
  )

  it('два прогона с браузерами разом: конец одного гасит осиротевшие, а соседние целы', async () => {
    const project = await createSuite('')
    rmSync(join(project.root, 'test/e2e/b.spec.ts'))
    project.write(
      'playwright.config.ts',
      "export default { testDir: './test/e2e', reporter: 'list', timeout: 60_000, globalTeardown: './test/teardown.ts' }\n",
    )
    project.write('test/teardown.ts', `export { killBrowsers as default } from '${REPO}/src/test/stack/index.ts'\n`)
    project.write(
      'test/e2e/a.spec.ts',
      `import { existsSync, writeFileSync } from 'node:fs'

import { expect } from '@playwright/test'

import stack from '../stack'
import { test } from './fixtures'

test('страница жива до конца прогона', async ({ page }) => {
  await page.goto(stack.host)
  writeFileSync('.tmp/running-' + process.env.RUN, 'идёт')
  await expect.poll(() => existsSync('.tmp/finish-' + process.env.RUN), { timeout: 50_000 }).toBe(true)
  await page.reload()
})
`,
    )
    const [first, second] = ['первый', 'второй'].map((name) =>
      startRunner(project, name, process.execPath, ['--bun', PLAYWRIGHT, 'test', `--output=.tmp/${name}`]),
    )
    await first!.started()
    await second!.started()
    const orphan = startProgram(project.root, 'bash', ['-c', 'exec -a /ms-playwright/chrome sleep 60'])
    await until('есть осиротевший браузер', () =>
      processesOf(project.root).some(({ argv }) => argv[0] === '/ms-playwright/chrome'),
    )

    expect(await first!.finish()).toBe(0)
    await orphan.exited
    expect(await second!.finish()).toBe(0)
  })

  it('сосед замолчал посреди прогона — воркер взамен упавшего прогон не останавливает', async () => {
    const project = await createSuite(
      "readiness: [async () => ((await Bun.file('.tmp/silent').exists()) ? 'почта не отвечает' : undefined)],",
    )
    project.write(
      'test/e2e/a.spec.ts',
      `import { writeFileSync } from 'node:fs'

import { test } from './fixtures'

test('падает сам', () => {
  writeFileSync('.tmp/silent', '')
  throw new Error('свой отказ')
})
`,
    )
    const run = startRunner(project, 'один', process.execPath, ['--bun', PLAYWRIGHT, 'test', '--workers=1'])
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('2 passed')
    expect(run.output()).not.toContain('почта не отвечает')
  })

  it.each([
    [['test'], 'остановлен'],
    [['test', '--ui-port=0'], 'жив'],
    [['test-server'], 'жив'],
  ])('раннер, запущенный с %j, после отказа %s', async (args, outcome) => {
    const { root, write } = await createProject()
    write('worker.ts', `import { stopRunOnExit } from '${REPO}/src/test/e2e/stand.ts'\n\nstopRunOnExit()\n`)
    write(
      'runner.ts',
      `process.on('SIGINT', () => { console.log('остановлен'); process.exit() })
await Bun.spawn(['bun', 'worker.ts']).exited
await Bun.sleep(300)
console.log('жив')
`,
    )
    const runner = startBun(root, ['runner.ts', ...args])
    await runner.exited
    expect(runner.output().trim()).toBe(outcome)
  })
})
