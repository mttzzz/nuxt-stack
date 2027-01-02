import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { expandScripts } from '../../src/cli/check-steps.ts'
import { createProject, type Project, removeProjects, run } from './helpers/project.ts'

/* A test that depends on luck, with a real `bun test` and `playwright test`. */

setDefaultTimeout(300_000)
afterEach(removeProjects)

/** Files note here that they have run. */
const RAN = `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('.tmp', { recursive: true })
appendFileSync('.tmp/ran', NAME + '\\n')
/** False the first time, true afterwards. */
const second = (key: string): boolean => existsSync('.tmp/' + key) || (writeFileSync('.tmp/' + key, ''), false)
`
const bunTest = (name: string, body: string): string =>
  `import { beforeAll, describe, expect, it } from 'bun:test'\n${RAN.replace('NAME', `'${name}'`)}${body}`

const GREEN = "it('green', () => {})\n"
const LUCKY = "describe('cart', () => {\n  it('is lucky', () => expect(second('lucky')).toBe(true))\n})\n"
const RED = "it('is red', () => expect(1).toBe(2))\n"

const UNIT = { 'test:unit': 'bun test ./test/unit --isolate' }
const ranOf = (project: Project): string[] => project.read('.tmp/ran').trim().split('\n').toSorted()

describe('--retry', () => {
  it.each(['', ' --parallel=3'])('bun test%s: only the files of the red tests run again, whole', async (flag) => {
    const project = createProject({
      scripts: { 'test:unit': `bun test ./test/unit --isolate${flag}` },
      files: {
        'test/unit/a.test.ts': bunTest('a', GREEN),
        'test/unit/orders/[id]/b.test.ts': bunTest('b', `${GREEN}${LUCKY}`),
        'test/unit/orders/c.test.ts': bunTest('c', GREEN),
        'test/unit/slow.test.ts': bunTest(
          'slow',
          "it('is slow', async () => { if (!second('slow')) await Bun.sleep(400) }, 200)\n",
        ),
      },
    })
    const { code, output, last } = await run(project, ['check', '--retry'])

    expect(ranOf(project)).toEqual(['a', 'b', 'b', 'c', 'slow', 'slow'])
    const flaky = ['test/unit/orders/[id]/b.test.ts › cart > is lucky', 'test/unit/slow.test.ts › is slow']
    const { outcome, steps } = project.result()
    expect(outcome).toBe('green')
    expect(steps).toMatchObject([{ step: 'test:unit', code: 0, passed: 5, failed: 0, skipped: 0, fails: [] }])
    expect(steps[0]?.flaky?.toSorted()).toEqual(flaky)
    for (const name of flaky) expect(output).toContain(`прошёл со второго раза: ${name}`)
    expect(last).toStartWith('ЗЕЛЕНО — проверок 1, тестов 5, со второго раза 2 (имена в .tmp/check/result.json), ')
    /* What it said the first time is not lost. */
    expect(project.read('.tmp/check/test-unit.log')).toContain('(fail) cart > is lucky')
    expect(code).toBe(0)
  })

  it('a big suite, where Bun lists the red tests once more at the end: they are not counted twice', async () => {
    const many = Array.from({ length: 30 }, (_, index) => [`test/unit/f${index}.test.ts`, bunTest('f', GREEN)])
    const project = createProject({
      scripts: UNIT,
      files: { ...Object.fromEntries(many), 'test/unit/b.test.ts': bunTest('b', LUCKY) },
    })
    const { code } = await run(project, ['check', '--retry'])
    expect(project.read('.tmp/check/test-unit.log')).toContain('1 tests failed:')
    expect(project.result().steps).toMatchObject([{ flaky: ['test/unit/b.test.ts › cart > is lucky'] }])
    expect(code).toBe(0)
  })

  it('without the flag nothing runs twice, and the red test is named', async () => {
    const project = createProject({ scripts: UNIT, files: { 'test/unit/b.test.ts': bunTest('b', LUCKY) } })
    const { code } = await run(project, ['check'])
    expect(ranOf(project)).toEqual(['b'])
    expect(project.result()).toMatchObject({
      outcome: 'red',
      steps: [{ failed: 1, fails: ['test/unit/b.test.ts › cart > is lucky'] }],
    })
    expect(project.result().steps[0]).not.toHaveProperty('flaky')
    expect(code).toBe(1)
  })

  it('red the second time too: only what has not passed either time is named as red', async () => {
    const project = createProject({
      scripts: UNIT,
      files: { 'test/unit/b.test.ts': bunTest('b', `${GREEN}${LUCKY}`), 'test/unit/c.test.ts': bunTest('c', RED) },
    })
    const { code, output, last } = await run(project, ['check', '--retry'])
    const lucky = 'test/unit/b.test.ts › cart > is lucky'
    expect(project.result()).toMatchObject({
      outcome: 'red',
      steps: [{ passed: 2, failed: 1, skipped: 0, fails: ['test/unit/c.test.ts › is red'], flaky: [lucky] }],
    })
    expect(output).toContain(`прошёл со второго раза: ${lucky}`)
    expect(last).toStartWith('КРАСНО: test:unit — ')
    expect(code).toBe(1)
  })

  it.each<[name: string, scripts: Record<string, string>, files: Record<string, string>]>([
    [
      'four red tests',
      UNIT,
      {
        'b.test.ts': bunTest(
          'b',
          `for (const n of [1, 2, 3, 4]) it('t' + n, () => expect(second('t' + n)).toBe(true))\n`,
        ),
      },
    ],
    [
      'an error outside the tests',
      UNIT,
      { 'b.test.ts': bunTest('b', `${LUCKY}if (!second('load')) throw new Error('at load')\n`) },
    ],
    ['a suite cut short', { 'test:unit': 'bun test ./test/unit --bail' }, { 'b.test.ts': bunTest('b', LUCKY) }],
    ['another check is red', { ...UNIT, lint: 'bun lint.ts' }, { 'b.test.ts': bunTest('b', LUCKY) }],
    [
      'a red step that is not a suite, though it prints like one',
      { 'test:unit': 'bun test ./test/unit; exit 0', 'test:docs': 'bun test ./test/unit' },
      { 'b.test.ts': bunTest('b', RED) },
    ],
  ])('no second try: %s', async (_name, scripts, files) => {
    const project = createProject({
      scripts,
      own: 'test:docs' in scripts ? ['test:docs'] : [],
      files: {
        'lint.ts': 'process.exit(1)\n',
        ...Object.fromEntries(Object.entries(files).map(([file, text]) => [`test/unit/${file}`, text])),
      },
    })
    const { code, output } = await run(project, ['check', '--retry'])
    expect(output).not.toContain(':retry')
    expect(project.result().outcome).toBe('red')
    expect(code).toBe(1)
  })

  it('a second suite of the script that the first one never let start is not taken for checked', async () => {
    const project = createProject({
      scripts: { 'test:unit': 'bun test ./test/unit/b.test.ts && bun test ./test/other' },
      files: { 'test/unit/b.test.ts': bunTest('b', LUCKY), 'test/other/c.test.ts': bunTest('c', RED) },
    })
    const { code } = await run(project, ['check', '--retry'])
    expect(project.result().outcome).toBe('red')
    expect(code).toBe(1)
  })

  it.each([
    ['red both times', ['check', '--retry'], RED, ['b', 'c', 'd']],
    ['red, and no second try is asked for', ['check'], LUCKY, ['b', 'c', 'd']],
    ['mended, and the next one is red', ['check', '--retry'], LUCKY, ['d']],
  ])('the commands of a suite that were not reached are named: %s', async (_name, args, first, left) => {
    const project = createProject({
      scripts: { 'test:unit': ['a', 'b', 'c', 'd'].map((name) => `bun test ./test/${name}`).join(' && ') },
      files: {
        'test/a/a.test.ts': bunTest('a', first),
        'test/b/b.test.ts': bunTest('b', GREEN),
        'test/c/c.test.ts': bunTest('c', RED),
        'test/d/d.test.ts': bunTest('d', GREEN),
      },
    })
    const { code, last } = await run(project, args)
    const commands = left.map((name) => `test:unit: bun test ./test/${name}`)
    expect(project.result()).toMatchObject({ outcome: 'red', notRun: commands })
    expect(last).toContain(`не запускались ${commands.join(' и ')}`)
    expect(code).toBe(1)
  })

  it('a script of several commands goes on from the failed one, and those it kept from running are counted', async () => {
    const project = createProject({
      scripts: {
        'test:unit': 'bun run first && bun run second && bun test ./test/unit/c.test.ts',
        first: 'bun test ./test/unit/a.test.ts',
        second: 'bun test ./test/unit/b',
      },
      files: {
        'test/unit/a.test.ts': bunTest('a', GREEN),
        'test/unit/b/it[1].test.ts': bunTest('b1', `${GREEN}${LUCKY}`),
        'test/unit/b/other.test.ts': bunTest('b2', GREEN),
        'test/unit/c.test.ts': bunTest('c', `${GREEN}it.skip('later', () => {})\n`),
      },
    })
    const { code } = await run(project, ['check', '--retry'])

    expect(ranOf(project)).toEqual(['a', 'b1', 'b1', 'b2', 'c'])
    expect(project.result()).toMatchObject({
      outcome: 'green',
      steps: [
        {
          passed: 5,
          failed: 0,
          skipped: 1,
          skips: ['test/unit/c.test.ts › later'],
          fails: [],
          flaky: [expect.stringContaining('it[1]')],
        },
      ],
    })
    expect(code).toBe(0)
  })

  it('a fast suite mended the second time lets the heavy ones start', async () => {
    const project = createProject({
      scripts: { ...UNIT, 'test:integration': 'bun test ./test/integration' },
      files: { 'test/unit/b.test.ts': bunTest('b', LUCKY), 'test/integration/i.test.ts': bunTest('i', GREEN) },
    })
    const { code } = await run(project, ['check', '--full', '--retry'])
    expect(project.result()).toMatchObject({
      outcome: 'green',
      notRun: [],
      steps: [
        { step: 'test:unit', flaky: [expect.any(String)] },
        { step: 'test:integration', passed: 1 },
      ],
    })
    expect(code).toBe(0)
  })
})

describe('--retry, Playwright', () => {
  const spec = (name: string, body: string): string =>
    `import { expect, test } from '@playwright/test'\n${RAN.replace('NAME', `'${name}'`)}${body}`
  /* Playwright loads a file in every process, so the tests note themselves. */
  const note = (name: string): string => `appendFileSync('.tmp/tests', '${name}\\n')`
  const portal = (config: string, files: Record<string, string>): Project =>
    createProject({
      scripts: { lint: 'bun ok.ts', 'test:e2e': 'bun ok.ts && bun --bun playwright test' },
      files: {
        'ok.ts': '',
        'playwright.config.ts': `export default { testDir: 'e2e', reporter: 'list', outputDir: '.tmp/results', workers: 1, ${config} }\n`,
        ...files,
      },
    })
  const LUCKY_SPEC = `test('is lucky', async ({}, info) => {
  ${note('lucky')}
  await info.attach('first.txt', { body: 'x' })
  if (!second('lucky')) { writeFileSync(info.outputPath('trace.txt'), 'the first try'); throw new Error('no luck') }
})
`

  it('only the file of the red test, with the rest of its serial group; the trace of the first try stays', async () => {
    const project = portal('', {
      'e2e/orders/[id].spec.ts': spec(
        'id',
        `test.describe.configure({ mode: 'serial' })\n${LUCKY_SPEC}test('after', () => { ${note('after')} })\n`,
      ),
      'e2e/xorders.spec.ts': spec('x', `test('other', () => { ${note('other')} })\n`),
    })
    const { code } = await run(project, ['check', '--full', '--retry'])

    expect(project.read('.tmp/tests').trim().split('\n').toSorted()).toEqual(['after', 'lucky', 'lucky', 'other'])
    expect(project.result()).toMatchObject({
      outcome: 'green',
      steps: [
        { step: 'lint' },
        {
          step: 'test:e2e',
          code: 0,
          passed: 3,
          failed: 0,
          skipped: 0,
          skips: [],
          flaky: ['e2e/orders/[id].spec.ts › is lucky'],
        },
      ],
    })
    expect([...new Bun.Glob('.tmp/results/*/trace.txt').scanSync({ cwd: project.root, dot: true })]).toHaveLength(1)
    expect(existsSync(join(project.root, '.tmp/check/test-e2e-retry.log'))).toBe(true)
    expect(code).toBe(0)
  })

  it('red, and the second time left out behind another red one of its group: it has not passed', async () => {
    const project = portal('', {
      'e2e/a.spec.ts': spec(
        'a',
        "test.describe.configure({ mode: 'serial' })\n" +
          "test('one', () => { if (second('one')) throw new Error('later') })\n" +
          "test('two', () => { throw new Error('always') })\n",
      ),
    })
    const { code } = await run(project, ['check', '--full', '--retry'])

    expect(project.result().steps[1]).toMatchObject({ passed: 0, failed: 2, skipped: 0, skips: [], flaky: [] })
    expect(project.result().steps[1]?.fails?.toSorted()).toEqual(['e2e/a.spec.ts › one', 'e2e/a.spec.ts › two'])
    expect(code).toBe(1)
  })

  it('a test written by a helper: the file that called it runs again', async () => {
    const project = portal('', {
      'kit/lucky.ts': spec('kit', `export const luckyTest = () => {\n${LUCKY_SPEC}}\n`),
      'e2e/a.spec.ts': "import { luckyTest } from '../kit/lucky.ts'\nluckyTest()\n",
      'e2e/b.spec.ts': spec('b', `test('other', () => { ${note('other')} })\n`),
    })
    const { code } = await run(project, ['check', '--full', '--retry'])

    expect(project.result().steps[1]).toMatchObject({ failed: 0, flaky: ['e2e/a.spec.ts › is lucky'] })
    expect(project.read('.tmp/tests').trim().split('\n').toSorted()).toEqual(['lucky', 'lucky', 'other'])
    expect(code).toBe(0)
  })

  it('two runs of Playwright in one script: only the failed one is repeated', async () => {
    const project = portal('', {
      'e2e/a.spec.ts': spec('a', `test('many @serial', () => { ${note('serial')} })\n${LUCKY_SPEC}`),
      'e2e/b.spec.ts': spec('b', `test('other', () => { ${note('other')} })\n`),
    })
    project.write(
      'package.json',
      project
        .read('package.json')
        .replace(
          '&& bun --bun playwright test',
          "&& bun --bun playwright test --grep-invert '@serial' && bun --bun playwright test --grep @serial",
        ),
    )
    const { code } = await run(project, ['check', '--full', '--retry'])

    expect(project.result().steps[1]).toMatchObject({ passed: 3, failed: 0, flaky: ['e2e/a.spec.ts › is lucky'] })
    expect(project.read('.tmp/tests').trim().split('\n').toSorted()).toEqual(['lucky', 'lucky', 'other', 'serial'])
    expect(code).toBe(0)
  })

  it('the second try finds no tests: said in words, and the step stays red', async () => {
    const project = portal("testIgnore: require('node:fs').existsSync('.tmp/lucky') ? '**' : []", {
      'e2e/a.spec.ts': spec('a', LUCKY_SPEC),
    })
    const { code, output } = await run(project, ['check', '--full', '--retry'])
    expect(output).toContain('второй раз эти тесты не нашлись')
    expect(code).toBe(1)
  })

  it.each<[name: string, config: string, files: Record<string, string>]>([
    ['the run stopped before other files', 'maxFailures: 1', {}],
    [
      'a setup project is red, and those that need it did not start',
      "projects: [{ name: 'setup', testMatch: /a\\.spec/ }, { name: 'main', testMatch: /b\\.spec/, dependencies: ['setup'] }]",
      {},
    ],
    [
      'an error outside the tests',
      "globalTeardown: './down.ts'",
      { 'down.ts': "export default () => { throw new Error('teardown') }\n" },
    ],
  ])('no second try: %s', async (_name, config, files) => {
    const project = portal(config, {
      'e2e/a.spec.ts': spec('a', LUCKY_SPEC),
      'e2e/b.spec.ts': spec('b', "test('other', () => {})\n"),
      ...files,
    })
    const { code, output } = await run(project, ['check', '--full', '--retry'])
    expect(output).not.toContain(':retry')
    expect(project.result().steps[1]).toMatchObject({ step: 'test:e2e', failed: 1 })
    expect(code).toBe(1)
  })
})

it('the guards see what the command runs, whatever the order of its flags', () => {
  const scripts = { lint: 'bun lint', 'test:e2e': 'playwright test' }
  for (const flags of ['--full', '--full --retry', '--retry --full']) {
    expect(expandScripts(`nuxt-stack check ${flags}`, scripts, [])).toBe('bun lint && playwright test')
  }
  expect(expandScripts('nuxt-stack check --retry', scripts, [])).toBe('bun lint')
  expect(expandScripts('nuxt-stack check --but lint --full && echo', scripts, [])).toBe('playwright test && echo')
})
