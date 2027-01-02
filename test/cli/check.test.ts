import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { processesOf } from '../../src/test/stack/processes.ts'
import { until } from '../stack/helpers/stands.ts'
import { createProject, type Project, removeProjects, run, start } from './helpers/project.ts'

/* Small projects and real processes: `bun run`, `bun test`, `playwright test`, git. */

setDefaultTimeout(300_000)
afterEach(removeProjects)

const GREEN_TEST = "import { it } from 'bun:test'\n\nit('складывает', () => {})\n"
const RED_TEST = "import { expect, it } from 'bun:test'\n\nit('считает НДС', () => {\n  expect(18).toBe(20)\n})\n"

const PROCESSES = join(import.meta.dirname, '../../src/test/stack/processes.ts')

/** A program in place of the linter: prints `text` and exits with `code`. */
const says = (text: string, code: number): string => `console.log(${JSON.stringify(text)})\nprocess.exit(${code})\n`
const OK = { 'ok.ts': says('чисто', 0) }

describe('итог', () => {
  it('всё зелёное: код 0, а последняя строка и result.json говорят одно и то же', async () => {
    const project = createProject({
      scripts: { 'fmt:check': 'bun ok.ts', lint: 'bun ok.ts', 'test:unit': 'bun test ./test/unit' },
      files: { ...OK, 'test/unit/a.test.ts': GREEN_TEST },
    })
    const { code, last } = await run(project, ['check'])

    const commit = project.git('rev-parse', 'HEAD')
    const { steps, ...rest } = project.result()
    expect(rest).toEqual({ outcome: 'green', commit, dirty: false, missing: [], notRun: [], elsewhere: [] })
    expect(steps).toEqual([
      { step: 'fmt:check', code: 0, seconds: expect.any(Number) },
      { step: 'lint', code: 0, seconds: expect.any(Number) },
      {
        step: 'test:unit',
        code: 0,
        seconds: expect.any(Number),
        passed: 1,
        failed: 0,
        skipped: 0,
        skips: [],
        fails: [],
      },
    ])
    expect(last).toMatch(new RegExp(`^ЗЕЛЕНО — проверок 3, тестов 1, \\d+ с, коммит ${commit.slice(0, 7)}$`, 'u'))
    expect(code).toBe(0)
  })

  it('what the first screens weigh is in the result, of this run only, a red page too', async () => {
    const measured = { js: 151.2, css: 27.7, font: 38, steps: 3 }
    const record = (page: string, js: number): string =>
      `import { recordMeasured } from '${join(import.meta.dirname, '../../src/test/e2e/measured.ts')}'\n` +
      `recordMeasured('${page}', ${JSON.stringify({ ...measured, js })})\n`
    const project = createProject({
      scripts: { lint: 'bun ok.ts', 'test:e2e': 'bun orders.ts && bun signin.ts' },
      files: {
        ...OK,
        'orders.ts': record('/orders/[id]', 300),
        'signin.ts': `${record('/auth/signin', 151.2)}process.exit(1)\n`,
      },
    })
    project.write('.tmp/first-screen/old.json', JSON.stringify(['/gone', measured]))
    await run(project, ['check', '--full'])
    expect(project.result()).toMatchObject({ outcome: 'red' })
    expect(project.result().firstScreen).toEqual({ '/auth/signin': measured, '/orders/[id]': { ...measured, js: 300 } })
    await run(project, ['check'])
    expect(project.result()).not.toHaveProperty('firstScreen')
  })

  it('две ошибки сразу: видны обе, с причиной и полным журналом', async () => {
    const project = createProject({
      scripts: { 'fmt:check': 'bun ok.ts', lint: 'bun lint.ts', 'test:unit': 'bun test ./test/unit' },
      files: { ...OK, 'lint.ts': says('a.ts:1:1: забыт await', 1), 'test/unit/a.test.ts': RED_TEST },
    })
    const { code, output, last } = await run(project, ['check'])

    expect(output).toContain('a.ts:1:1: забыт await')
    expect(output).toContain('(fail) считает НДС')
    expect(output).toContain('Expected: 20')
    for (const log of ['.tmp/check/lint.log', '.tmp/check/test-unit.log']) {
      expect(output).toContain(`весь вывод: ${log}`)
      expect(existsSync(join(project.root, log))).toBe(true)
    }
    expect(last).toStartWith('КРАСНО: lint, test:unit — проверок 3, тестов 1, ')
    expect(project.result()).toMatchObject({
      outcome: 'red',
      steps: [{ code: 0 }, { code: 1 }, { code: 1, failed: 1 }],
    })
    expect(code).toBe(1)
  })

  /* `bun test` takes the files in the order of the disk: the red one is first or last. */
  it.each(['a', 'e'])('причина падения не тонет в прошедших тестах, а в журнале лежит всё: %s.test.ts', async (red) => {
    const many = Array.from({ length: 100 }, (_, index) => `it('зелёный ${index}', () => {})`).join('\n')
    const project = createProject({
      scripts: {
        'test:unit': `bun test ${[red, 'b', 'c', 'd']
          .toSorted()
          .map((name) => `./test/unit/${name}.test.ts`)
          .join(' ')}`,
      },
      files: Object.fromEntries(
        ['b', 'c', 'd'].map((name) => [`test/unit/${name}.test.ts`, `import { it } from 'bun:test'\n${many}\n`]),
      ),
    })
    project.write(`test/unit/${red}.test.ts`, RED_TEST)
    const { output } = await run(project, ['check'])

    expect(output).toContain('(fail) считает НДС')
    expect(output).toContain(`test/unit/${red}.test.ts:`)
    expect(output).not.toMatch(/\(pass\)|test\/unit\/[bcd]\.test\.ts:/u)
    expect(project.read('.tmp/check/test-unit.log')).toContain('(pass) зелёный 99')
  })

  it.each([
    ['появилось посреди проверки', "await Bun.write('new.ts', '')\n", false],
    ['исчезло посреди проверки', "await Bun.file('new.ts').delete()\n", true],
  ])('незакоммиченное названо, даже если оно %s', async (_name, lint, isThere) => {
    const project = createProject({ scripts: { lint: 'bun lint.ts' }, files: { 'lint.ts': lint } })
    if (isThere) project.write('new.ts', '')
    const { last } = await run(project, ['check'])
    expect(last).toEndWith(' и незакоммиченное')
    expect(project.result().dirty).toBe(true)
  })

  it('шаг погасила система — он красный, и сказано, чем', async () => {
    const project = createProject({
      scripts: { lint: 'bun self.ts', 'test:unit': 'bun runner.ts' },
      files: {
        'self.ts': "process.kill(process.pid, 'SIGKILL')\n",
        /* `bun run` itself: its exit code is then empty. */
        'runner.ts': `import { argvOf, parentOf } from '${PROCESSES}'
let pid = process.pid
while (!argvOf(pid).includes('--no-orphans')) pid = parentOf(pid)
process.kill(pid, 'SIGKILL')
`,
      },
    })
    const { code, output, last } = await run(project, ['check'])
    expect(output).toContain('terminated by signal SIGKILL')
    expect(last).toStartWith('КРАСНО: lint, test:unit — ')
    expect(code).toBe(1)
  })
})

describe('какие проверки идут', () => {
  /* Each one waits for the others: run one after another, none would ever see the rest arrive. */
  const MEET = `import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
const [name, ...others] = process.argv.slice(2)
mkdirSync('.tmp', { recursive: true })
writeFileSync(\`.tmp/here-\${name}\`, '')
const deadline = Date.now() + 60_000
while (!others.every((other) => existsSync(\`.tmp/here-\${other}\`))) {
  if (Date.now() > deadline) throw new Error(\`\${name} ждал один\`)
  await Bun.sleep(10)
}
`

  it('независимые — разом, свои — вместе с ними', async () => {
    const project = createProject({
      scripts: { lint: 'bun meet.ts lint docs', docs: 'bun meet.ts docs lint', deploy: 'bun gone.ts' },
      own: ['docs'],
      files: { 'meet.ts': MEET },
    })
    const { code } = await run(project, ['check'])
    expect(project.result().steps.map(({ step }) => step)).toEqual(['lint', 'docs'])
    expect(code).toBe(0)
  })

  it.each<[string, (project: Project) => void]>([
    ['обычный проект', () => {}],
    ['имена файлов сменились посреди проверки', ({ write }) => write('.tmp/edit', '')],
    ['пропускать подготовку в этом проекте нельзя', ({ write }) => write('.tmp/import', '../../../base/price')],
  ])('.nuxt готов до всех, и готовят его один раз: %s', async (_name, change) => {
    const needsNuxt = `const isReady = () => Bun.file('.nuxt/ready').exists()
if (await Bun.file('.tmp/edit').exists()) await Bun.write('app/pages/new.vue', '')
for (let i = 0; i < 30; i += 1) {
  if (!(await isReady())) throw new Error('нет .nuxt')
  await Bun.sleep(10)
}
`
    const project = createProject({
      scripts: {
        lint: 'bun reads.ts',
        typecheck: 'nuxt-stack prepare && bun reads.ts',
        'lint:vue': 'bun reads.ts',
        'test:component': 'bun reads.ts',
      },
      files: { 'reads.ts': needsNuxt },
    })
    change(project)
    const { code, output } = await run(project, ['check'])
    expect({ code, output }).toMatchObject({ code: 0 })
    expect(project.prepares()).toBe(1)
  })

  it('lint:vue goes after typecheck, a red one too: they share a cache', async () => {
    const project = createProject({
      scripts: { typecheck: 'bun types.ts', 'lint:vue': 'bun vue.ts' },
      files: {
        'types.ts': "await Bun.sleep(400)\nawait Bun.write('.tmp/types', '')\nprocess.exit(1)\n",
        'vue.ts': "process.exit((await Bun.file('.tmp/types').exists()) ? 0 : 1)\n",
      },
    })
    await run(project, ['check'])

    expect(project.result()).toMatchObject({
      steps: [
        { step: 'typecheck', code: 1 },
        { step: 'lint:vue', code: 0 },
      ],
    })
  })

  it('не собрался .nuxt — остальные не начинаются: их ошибки были бы от этого же', async () => {
    const project = createProject({
      scripts: { lint: 'bun ok.ts', typecheck: 'nuxt-stack prepare && bun ok.ts' },
      files: OK,
    })
    project.write('.tmp/broken', '')
    const { code, output, last } = await run(project, ['check'])
    expect(output).toContain('nuxt prepare упал с кодом 3')
    expect(last).toStartWith('КРАСНО: prepare — проверок 1, не запускались lint и typecheck, ')
    expect(code).toBe(1)
  })

  it.each([
    [
      'nuxt prepare без пакета',
      { scripts: { typecheck: 'bun --bun nuxt prepare && bun ok.ts' } },
      'в typecheck замените',
    ],
    [
      'своя проверка, которой нет',
      { scripts: { lint: 'bun ok.ts' }, own: ['lnit'] },
      'зовёт lnit, а в scripts такого нет',
    ],
    ['проверять нечего', { scripts: { dev: 'nuxt dev' } }, 'в scripts нет ни одной проверки'],
  ])('%s — отказ, а не «зелено»', async (_name, options, reason) => {
    const project = createProject({ ...options, files: OK })
    const { code, last } = await run(project, ['check'])
    expect(last).toContain(reason)
    expect(code).toBe(1)
  })
})

describe('--full', () => {
  const scripts = {
    lint: 'bun lint.ts',
    'test:integration': 'bun heavy.ts integration',
    'test:e2e': 'bun heavy.ts e2e',
  }
  /* The suites share one database: the second must not find the first still running. */
  const HEAVY = `import { existsSync, rmSync, writeFileSync } from 'node:fs'
if (existsSync('.tmp/busy')) throw new Error('база занята другим набором')
writeFileSync('.tmp/busy', '')
await Bun.sleep(300)
rmSync('.tmp/busy')
console.log(process.argv[2], 'сломан')
process.exit(1)
`

  it('тяжёлые — на зелёных быстрых, по очереди, и второй идёт после упавшего первого', async () => {
    const project = createProject({ scripts, files: { 'lint.ts': says('чисто', 0), 'heavy.ts': HEAVY } })
    const { output, last } = await run(project, ['check', '--full'])
    expect(output).toContain('integration сломан')
    expect(output).toContain('e2e сломан')
    expect(last).toStartWith('КРАСНО: test:integration, test:e2e — проверок 3, ')
  })

  it('быстрые красные — тяжёлые не начинаются, и это сказано', async () => {
    const project = createProject({ scripts, files: { 'lint.ts': says('плохо', 1), 'heavy.ts': HEAVY } })
    const { last } = await run(project, ['check', '--full'])
    expect(last).toStartWith('КРАСНО: lint — проверок 1, не запускались test:integration и test:e2e, ')
    expect(project.result().notRun).toEqual(['test:integration', 'test:e2e'])
  })

  it('без флага тяжёлых нет вовсе', async () => {
    const project = createProject({ scripts, files: { 'lint.ts': says('чисто', 0), 'heavy.ts': HEAVY } })
    const { code } = await run(project, ['check'])
    expect(project.result()).toMatchObject({ notRun: [], steps: [{ step: 'lint' }] })
    expect(code).toBe(0)
  })
})

describe('забытый .only', () => {
  it('в bun test — ошибка', async () => {
    const project = createProject({
      scripts: { 'test:unit': 'bun test ./test/unit' },
      files: { 'test/unit/a.test.ts': GREEN_TEST.replace('it(', 'it.only(') },
    })
    const { code, output } = await run(project, ['check'])
    expect(output).toContain('.only is disabled in CI')
    expect(code).toBe(1)
  })

  it('в Playwright — ошибка и тогда, когда проект forbidOnly не задал, а прогонов в команде два', async () => {
    const project = createProject({
      scripts: {
        lint: 'bun ok.ts',
        'test:e2e': 'bun --bun playwright test --grep-invert @serial && bun --bun playwright test --grep @serial',
      },
      files: {
        ...OK,
        'playwright.config.ts': "export default { testDir: 'e2e', reporter: 'list' }\n",
        'e2e/a.spec.ts':
          "import { test } from '@playwright/test'\n\ntest.only('один', () => {})\ntest('два', () => {})\ntest('@serial три', () => {})\n",
      },
    })
    const { code, output } = await run(project, ['check', '--full'])
    expect(output).toContain("item focused with '.only' is not allowed")
    expect(code).toBe(1)
  })
})

describe('пропущенные тесты', () => {
  it('a big run, where Bun lists them once more at the end: each is named once, with its own file', async () => {
    const files = Array.from({ length: 30 }, (_, index) => [`test/unit/f${index}.test.ts`, GREEN_TEST])
    const project = createProject({
      scripts: { 'test:unit': 'bun test ./test/unit' },
      files: {
        ...Object.fromEntries(files),
        'test/unit/a.test.ts': "import { it } from 'bun:test'\n\nit.skip('no key', () => {})\nit.todo('some day')\n",
      },
    })
    const { output } = await run(project, ['check'])
    expect(readFileSync(join(project.root, '.tmp/check/test-unit.log'), 'utf8')).toContain('tests skipped:')
    expect(output).toContain('пропущено 2')
    expect(project.result().steps).toMatchObject([
      { skipped: 2, skips: ['test/unit/a.test.ts › no key', 'test/unit/a.test.ts › some day'] },
    ])
  })

  it('bun test: посчитаны и названы, в нескольких прогонах одной команды тоже', async () => {
    const project = createProject({
      scripts: { 'test:unit': 'bun test ./test/unit/a.test.ts && bun test ./test/unit/b.test.ts --parallel=2' },
      files: {
        'test/unit/a.test.ts':
          "import { describe, it } from 'bun:test'\n\ndescribe('шлюз', () => {\n  it.skipIf(true)('нужен BROWSER_E2E', () => {})\n  it('идёт', () => {})\n})\nconsole.log(' 7 pass')\n",
        'test/unit/b.test.ts': "import { it } from 'bun:test'\n\nit.todo('когда-нибудь')\nit('идёт', () => {})\n",
      },
    })
    const { code, last } = await run(project, ['check'])
    expect(project.result().steps).toMatchObject([
      {
        passed: 2,
        failed: 0,
        skipped: 2,
        skips: ['test/unit/a.test.ts › шлюз > нужен BROWSER_E2E', 'test/unit/b.test.ts › когда-нибудь'],
      },
    ])
    expect(last).toContain('тестов 2, пропущено 2 (имена в .tmp/check/result.json)')
    expect(code).toBe(0)
  })

  it('Playwright: с причиной, а отчёт проекта остаётся его', async () => {
    const project = createProject({
      scripts: { lint: 'bun ok.ts', 'test:e2e': 'bun --bun playwright test' },
      files: {
        ...OK,
        'playwright.config.ts': "export default { testDir: 'e2e', reporter: 'list' }\n",
        'e2e/pay.spec.ts': `import { expect, test } from '@playwright/test'

test.describe('оплата', () => {
  test('картой', () => {
    test.skip(true, 'нет ключа банка')
  })
  test('наличными', () => {})
  test.fixme('переводом', () => {})
  test('в долг', () => {
    expect(1).toBe(2)
  })
})
`,
      },
    })
    const { output } = await run(project, ['check', '--full'])
    expect(project.result().steps[1]).toMatchObject({
      passed: 1,
      failed: 1,
      skipped: 2,
      skips: ['e2e/pay.spec.ts › оплата > картой: нет ключа банка', 'e2e/pay.spec.ts › оплата > переводом'],
      fails: ['e2e/pay.spec.ts › оплата > в долг'],
    })
    expect(output).toContain('1) e2e/pay.spec.ts:9:3 › оплата › в долг')
  })
})

describe('чего нет на диске, то не проверено', () => {
  const scripts = { 'fmt:check': 'bun ok.ts' }

  it('файл, который ведёт git, пропал — названо, и код — свой, не красного', async () => {
    const project = createProject({ scripts, files: { ...OK, 'docs/a.md': '', 'docs/b.md': '', 'AGENTS.md': '' } })
    for (const file of ['docs/a.md', 'AGENTS.md']) project.remove(file)
    const { code, last } = await run(project, ['check'])
    expect(last).toStartWith('ПРОВЕРЕНО НЕ ВСЁ, здесь нет: AGENTS.md, docs/a.md — проверок 1, ')
    expect(project.result()).toMatchObject({ outcome: 'incomplete', missing: ['AGENTS.md', 'docs/a.md'] })
    expect(code).toBe(3)

    /* Deleted it yourself: git knows that. */
    project.git('rm', '-q', '--cached', 'docs/a.md', 'AGENTS.md')
    expect(await run(project, ['check'])).toMatchObject({ code: 0 })
  })

  it('снимок дорожки: git пропажи не видит, её выдаёт номер настоящего коммита', async () => {
    const project = createProject({ scripts, files: OK })
    const source = 'a'.repeat(40)
    const { code, last } = await run(project, ['check'], { LANE_SOURCE_COMMIT: source })
    expect(last).toStartWith('ПРОВЕРЕНО НЕ ВСЁ, здесь нет: документы и другое, что дорожка не возит на эту машину — ')
    expect(last).toEndWith('коммит aaaaaaa')
    expect(project.result()).toMatchObject({ outcome: 'incomplete', commit: source })
    expect(code).toBe(3)
  })

  it('the format is checked elsewhere: it does not run here, and what is not here is no gap', async () => {
    const project = createProject({
      scripts: { 'fmt:check': 'bun bad.ts', 'test:docs': 'bun bad.ts', lint: 'bun ok.ts' },
      own: ['test:docs'],
      files: { ...OK, 'bad.ts': says('плохо', 1) },
    })
    const env = { LANE_SOURCE_COMMIT: 'a'.repeat(40) }
    const { code, last } = await run(project, ['check', '--but', 'fmt:check,test:docs'], env)
    expect(last).toStartWith('ЗЕЛЕНО — проверок 1, проверяются отдельно fmt:check и test:docs, ')
    expect(project.result()).toMatchObject({ outcome: 'green', elsewhere: ['fmt:check', 'test:docs'] })
    expect(code).toBe(0)
    /* Not named, it runs. */
    expect(await run(project, ['check', '--but', 'test:docs'], env)).toMatchObject({ code: 1 })
    /* A slip of the pen would leave the step out on both machines. */
    const { code: slip, output } = await run(project, ['check', '--but', 'format'], env)
    expect(output).toContain('--but: такого шага нет: format')
    expect(slip).not.toBe(0)
  })

  it('красное важнее неполного', async () => {
    const project = createProject({ scripts, files: { 'ok.ts': says('плохо', 1), 'docs/a.md': '' } })
    project.remove('docs/a.md')
    const { code, last } = await run(project, ['check'])
    expect(last).toStartWith('КРАСНО: fmt:check — ')
    expect(project.result().missing).toEqual(['docs/a.md'])
    expect(code).toBe(1)
  })
})

describe('прерванная', () => {
  /* The step ignores signals, and its child has moved to its own session, like a browser or a server. */
  const HANGS = `import { spawn } from 'node:child_process'
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => {})
spawn('sh', ['-c', 'trap "" INT TERM HUP; while :; do sleep 1; done'], { detached: true, stdio: 'ignore' })
await Bun.write('.tmp/hangs', '')
setInterval(() => {}, 1_000)
`
  const alive = ({ root }: Project): string[] => processesOf(root).map(({ argv }) => argv.join(' '))

  it('шаги, которые вышли по сигналу сами, — не упавшие, и итога нет', async () => {
    const project = createProject({
      scripts: { lint: 'bun waits.ts', 'test:unit': 'bun waits.ts' },
      files: { 'waits.ts': 'setInterval(() => {}, 1_000)\n' },
    })
    const running = start(project, ['check'])
    const waiting = (): number => alive(project).filter((command) => command.includes('waits.ts')).length
    await until('оба шага идут', () => waiting() >= 2, 120_000)
    running.kill('SIGINT')
    expect(await running.exited).toBe(130)
    expect(running.output()).toBe('ПРЕРВАНО: итога нет\n')
    expect(existsSync(join(project.root, '.tmp/check/result.json'))).toBe(false)
  })

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 130],
    /* There is no one left to report this to, but nothing must be left behind either. */
    ['SIGKILL', null],
  ] as const)('%s: от проверок ничего не остаётся, и прежнего итога тоже', async (signal, expected) => {
    const project = createProject({
      scripts: { lint: 'bun hangs.ts', 'test:unit': 'bun ok.ts' },
      files: { ...OK, 'hangs.ts': HANGS },
    })
    project.write('.tmp/check/result.json', '{ "outcome": "green" }')
    const running = start(project, ['check'])
    await until('шаг запущен', () => existsSync(join(project.root, '.tmp/hangs')), 120_000)
    await running.printed('✓ test:unit')
    expect(alive(project).some((command) => command.includes('while :'))).toBe(true)

    running.kill(signal)
    expect(await running.exited).toBe(expected)
    await until('процессы вышли', () => alive(project).length === 0, 60_000)
    expect(existsSync(join(project.root, '.tmp/check/result.json'))).toBe(false)
    if (expected !== null) {
      expect(running.output().trimEnd()).toEndWith('ПРЕРВАНО: итога нет')
      expect(running.output()).not.toContain('✗')
    }
  })
})
