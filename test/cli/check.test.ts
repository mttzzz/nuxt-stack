import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { processesOf } from '../../src/test/stack/processes.ts'
import { until } from '../stack/helpers/stands.ts'
import { createProject, type Project, removeProjects, run, start } from './helpers/project.ts'

/* Маленькие проекты и настоящие процессы: `bun run`, `bun test`, `playwright test`, git. */

setDefaultTimeout(300_000)
afterEach(removeProjects)

const GREEN_TEST = "import { it } from 'bun:test'\n\nit('складывает', () => {})\n"
const RED_TEST = "import { expect, it } from 'bun:test'\n\nit('считает НДС', () => {\n  expect(18).toBe(20)\n})\n"

/** Программа вместо линтера: говорит `text` и выходит с `code`. */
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
    expect(rest).toEqual({ outcome: 'green', commit, dirty: false, missing: [], notRun: [] })
    expect(steps).toEqual([
      { step: 'fmt:check', code: 0, seconds: expect.any(Number) },
      { step: 'lint', code: 0, seconds: expect.any(Number) },
      { step: 'test:unit', code: 0, seconds: expect.any(Number), passed: 1, failed: 0, skipped: 0, skips: [] },
    ])
    expect(last).toMatch(new RegExp(`^ЗЕЛЕНО — проверок 3, тестов 1, \\d+ с, коммит ${commit.slice(0, 7)}$`, 'u'))
    expect(code).toBe(0)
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

  it('причина падения не тонет в прошедших тестах, а в журнале лежит всё', async () => {
    const many = Array.from({ length: 100 }, (_, index) => `it('зелёный ${index}', () => {})`).join('\n')
    const project = createProject({
      scripts: { 'test:unit': 'bun test ./test/unit' },
      files: Object.fromEntries(
        ['b', 'c', 'd'].map((name) => [`test/unit/${name}.test.ts`, `import { it } from 'bun:test'\n${many}\n`]),
      ),
    })
    project.write('test/unit/a.test.ts', RED_TEST)
    const { output } = await run(project, ['check'])

    expect(output).toContain('(fail) считает НДС')
    expect(output).toContain('test/unit/a.test.ts:')
    expect(output).not.toMatch(/\(pass\)|test\/unit\/[bcd]\.test\.ts:/u)
    expect(project.read('.tmp/check/test-unit.log')).toContain('(pass) зелёный 99')
  })

  it('незакоммиченное названо, и правка посреди проверки тоже', async () => {
    const project = createProject({
      scripts: { lint: 'bun lint.ts' },
      files: { 'lint.ts': "await Bun.write('new.ts', '')\n" },
    })
    const { last } = await run(project, ['check'])
    expect(last).toEndWith(' и незакоммиченное')
    expect(project.result().dirty).toBe(true)

    project.write('lint.ts', '')
    expect((await run(project, ['check'])).last).toEndWith(' и незакоммиченное')
  })

  it('шаг погасила система — сказано, чем', async () => {
    const project = createProject({
      scripts: { lint: 'bun lint.ts' },
      files: { 'lint.ts': "process.kill(process.pid, 'SIGKILL')\n" },
    })
    const { code, output } = await run(project, ['check'])
    expect(output).toContain('terminated by signal SIGKILL')
    expect(code).toBe(1)
  })
})

describe('какие проверки идут', () => {
  /* Каждая ждёт остальных: по очереди не дождалась бы ни одна. */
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

  it('.nuxt готов до всех, и готовят его один раз', async () => {
    const needsNuxt = "if (!(await Bun.file('.nuxt/ready').exists())) throw new Error('нет .nuxt')\n"
    const project = createProject({
      scripts: {
        lint: 'bun reads.ts',
        typecheck: 'nuxt-stack prepare && bun reads.ts',
        'lint:vue': 'bun reads.ts',
        'test:component': 'bun reads.ts',
      },
      files: { 'reads.ts': needsNuxt },
    })
    const { code, output } = await run(project, ['check'])
    expect({ code, output }).toMatchObject({ code: 0 })
    expect(project.prepares()).toBe(1)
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
  /* База у наборов одна: второй не вправе застать первый. */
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
    })
    expect(output).toContain('1) e2e/pay.spec.ts:9:3 › оплата › в долг')
  })
})

describe('чего нет на диске, то не проверено', () => {
  const scripts = { 'fmt:check': 'bun ok.ts' }

  it('файл, который ведёт git, пропал — названо, и код не ноль', async () => {
    const project = createProject({ scripts, files: { ...OK, 'docs/a.md': '', 'docs/b.md': '', 'AGENTS.md': '' } })
    for (const file of ['docs/a.md', 'AGENTS.md']) project.remove(file)
    const { code, last } = await run(project, ['check'])
    expect(last).toStartWith('ПРОВЕРЕНО НЕ ВСЁ, здесь нет: AGENTS.md, docs/a.md — проверок 1, ')
    expect(project.result()).toMatchObject({ outcome: 'incomplete', missing: ['AGENTS.md', 'docs/a.md'] })
    expect(code).toBe(1)

    /* Удалил сам — git это знает. */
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
    expect(code).toBe(1)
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
  /* Шаг глух к сигналам, а его ребёнок ушёл в свою сессию — как браузер или сервер. */
  const HANGS = `import { spawn } from 'node:child_process'
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => {})
spawn('sh', ['-c', 'trap "" INT TERM HUP; while :; do sleep 1; done'], { detached: true, stdio: 'ignore' })
await Bun.write('.tmp/hangs', '')
setInterval(() => {}, 1_000)
`
  const alive = ({ root }: Project): string[] => processesOf(root).map(({ argv }) => argv.join(' '))

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 130],
    /* Сказать об этом уже некому, но и остаться ничего не должно. */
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
