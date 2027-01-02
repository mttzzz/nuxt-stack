/* ALL PROJECT CHECKS IN ONE COMMAND. Independent ones run in parallel, and all errors are visible, not just
   the first; heavy ones start only after the fast ones are green. The last line is the summary for a human,
   `.tmp/check/result.json` is the same for a program. Exit code 0 only when everything has been checked:
   whatever is missing in this copy of the project is named. */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { forgetMeasured, readMeasured } from '../test/e2e/measured.ts'
import type { TestStack } from '../test/stack/index.ts'
import { onlyFiles, type ScriptCommand, suiteCommands } from './check-retry.ts'
import { butOf, type CheckSteps, checkSteps, expandScripts } from './check-steps.ts'

const LOGS = '.tmp/check'
const RESULT = `${LOGS}/result.json`
const TAIL_LINES = 60
const GRACE_MS = 3_000
/** More red tests than this are a broken project, not a test that depends on luck. */
const MAX_RETRIED = 3

interface Manifest {
  scripts?: Record<string, string>
  'nuxt-stack'?: { check?: string[] }
}

interface TestCounts {
  passed: number
  failed: number
  skipped: number
  /** Names of skipped tests, for Playwright with the reason. Empty if the script itself hides them: `--only-failures`. */
  skips: string[]
  /** Names of failed tests, `file › test`. */
  fails: string[]
}

interface StepResult extends Partial<TestCounts> {
  step: string
  code: number
  seconds: number
  /** Red the first time and green the second one, `--retry` only. */
  flaky?: string[]
}

/** Suite summaries as `bun test` prints them, one of each command. The «Ran …» line tells them apart from similar text printed by the tests themselves. */
const summariesOf = (output: string): string[] | null => output.match(/(?:^ *\d+ .+\n)+^Ran \d+ tests? across /gmu)

function countTests(output: string): Partial<TestCounts> {
  const summaries = summariesOf(output)
  if (summaries === null) return {}
  const total = (kind: string): number =>
    Array.from(summaries.join('\n').matchAll(new RegExp(`^ *(?<count>\\d+) ${kind}$`, 'gmu'))).reduce(
      (sum, { groups }) => sum + Number(groups?.count),
      0,
    )
  const skips: string[] = []
  const fails: string[] = []
  let file = ''
  /* After the last file of a big run Bun lists the skipped and failed tests once more, without their files. */
  const listed = output.replaceAll(
    /^\d+ tests? (?:skipped|todo|failed):\n(?:\((?:skip|todo|fail)\) .+\n(?: +\^ .+\n)*)+/gmu,
    '',
  )
  for (const line of listed.split('\n')) {
    file = /^(?<file>\S+\.[cm]?[jt]sx?):$/u.exec(line)?.groups?.file ?? file
    const name = /^\((?:skip|todo)\) (?<name>.+)$/u.exec(line)?.groups?.name
    if (name !== undefined) skips.push(`${file} › ${name}`)
    const failure = /^\(fail\) (?<name>.+?)(?: \[[\d.]+m?s\])?$/u.exec(line)?.groups?.name
    if (failure !== undefined) fails.push(`${file} › ${failure}`)
  }
  return { passed: total('pass'), failed: total('fail'), skipped: total('skip') + total('todo'), skips, fails }
}

/** The end of the output without passed tests and their file headers: in a big suite they would push the cause out of view. */
const endOf = (output: string): string =>
  output
    .replaceAll(/^(?:\((?:pass|skip|todo)\) |\$ |error: script ".+" exited with code ).*\n/gmu, '')
    .replaceAll(/^\S+\.[cm]?[jt]sx?:\n(?=\n*(?:\S+\.[cm]?[jt]sx?:\n| *\d+ pass\n|\d+ tests? failed:\n))/gmu, '')
    .replaceAll(/\n{3,}/gu, '\n\n')
    .trim()
    .split('\n')
    .slice(-TAIL_LINES)
    .join('\n')

/** Prints the line of a step and, for a failed one, what happened. */
function report(result: StepResult, trouble: string): StepResult {
  const { step, code, seconds, passed = 0, failed = 0, skipped = 0 } = result
  const facts = [`${code === 0 ? '✓' : '✗'} ${step.padEnd(16)} ${seconds.toFixed(1)} с`]
  if (passed + failed > 0) facts.push(`тестов ${passed + failed}`)
  if (skipped > 0) facts.push(`пропущено ${skipped}`)
  console.log(facts.join(', '))
  if (code !== 0) console.log(trouble.replaceAll(/^/gmu, '    '))
  return result
}

const running = new Set<ChildProcess>()
let isInterrupted = false

async function interrupt(): Promise<void> {
  isInterrupted = true
  for (const child of running) child.kill('SIGTERM')
  /* Whatever is deaf to SIGTERM is killed by force as soon as we exit. */
  await Promise.race([Promise.all(Array.from(running, (child) => once(child, 'exit'))), delay(GRACE_MS)])
  console.log('ПРЕРВАНО: итога нет')
  process.exit(130)
}

const logOf = (step: string): string => `${LOGS}/${step.replaceAll(/[^\w.-]/gu, '-')}.log`

/** A step with its own log; `command` is what follows `bun run`. */
async function run(step: string, command: readonly string[] = [step]): Promise<StepResult> {
  const log = logOf(step)
  /* A new file, not the old one overwritten from the beginning: a neighboring run may still be writing to the old one. */
  rmSync(log, { force: true })
  const output = openSync(log, 'a')
  const from = performance.now()
  /* `--no-orphans`: everything the step started stops with it, even in its own session, whatever we die of. */
  const child = spawn(process.execPath, ['run', '--no-orphans', ...command], {
    env: {
      ...process.env,
      /* With it `bun test` rejects a forgotten `.only`; without it, it passes green after running just that one test. */
      CI: '1',
      NO_COLOR: '1',
      /* With these Bun prints less, and skipped tests lose their names. */
      AGENT: undefined,
      CLAUDECODE: undefined,
      REPL_ID: undefined,
      PW_TEST_REPORTER: fileURLToPath(new URL('./check-playwright.ts', import.meta.url)),
    },
    stdio: ['ignore', output, output],
  })
  closeSync(output)
  running.add(child)
  const [code]: (number | null)[] = await once(child, 'exit')
  running.delete(child)
  /* Only exit from here: a step that was shut down is not a failed one. */
  if (isInterrupted) return new Promise(() => {})
  const text = Bun.stripANSI(readFileSync(log, 'utf8'))
  const seconds = (performance.now() - from) / 1_000
  return report({ step, code: code ?? 1, seconds, ...countTests(text) }, `${endOf(text)}\nвесь вывод: ${log}`)
}

const fileOf = (name: string): string => name.split(' › ', 1)[0]!

/** `sh` gets the text as an argument of its own: nothing in it is for `bun run` to read. */
const runCommands = (step: string, commands: readonly string[]): Promise<StepResult> =>
  run(step, ['sh', '-c', commands.join(' && ')])

const quoted = (argument: string): string => `'${argument.replaceAll("'", String.raw`'\''`)}'`

/** Every failure of the step is a test with a name, and there are few of them. A crash, an error outside the tests and
 *  a suite cut short are not: what they left unchecked nobody knows. */
function isRetryable({ step, failed = 0, fails = [] }: StepResult): boolean {
  const isNamed = failed > 0 && fails.length === failed && fails.every((name) => fileOf(name) !== '')
  return isNamed && failed <= MAX_RETRIED && !/^ *\d+ (?:errors?|not run)$/mu.test(readFileSync(logOf(step), 'utf8'))
}

/** Both tries together: red is what the second one has not seen pass. */
function joined(first: StepResult, again: StepResult): StepResult {
  const { passed = 0, failed = 0, skipped = 0, skips = [], fails = [], flaky = [] } = first
  const files = new Set(fails.map(fileOf))
  /* The rest of a serial group is left out after its red test: that is no pass. A reason may follow the name of a skipped one. */
  const leftOut = fails.filter((name) => again.skips?.some((skip) => skip.startsWith(name)))
  const red = [...new Set([...(again.fails ?? []), ...leftOut])]
  /* For the same reason the rest of its file may have been left out the first time, and the second time it ran. */
  const left = [
    ...skips.filter((name) => !files.has(fileOf(name))),
    ...(again.skips ?? []).filter((name) => files.has(fileOf(name)) && !leftOut.some((own) => name.startsWith(own))),
  ]
  const made = skips.length - left.length
  return {
    step: first.step,
    code: again.code,
    seconds: first.seconds + again.seconds,
    passed: passed + failed + made - red.length,
    failed: red.length,
    skipped: skipped - made,
    skips: left,
    fails: red,
    flaky: [...new Set([...flaky, ...fails.filter((name) => !red.includes(name))])],
  }
}

/** Where in the script it has stopped: every command of tests that has run left a summary, and the last of them failed. */
function stoppedAt(step: string, commands: readonly ScriptCommand[]): number {
  const ran = summariesOf(readFileSync(logOf(step), 'utf8'))?.length ?? 0
  return commands.indexOf(commands.filter(({ runner }) => runner !== undefined)[ran - 1]!)
}

/** Suites that went on after a second try, and from which command. */
const goneOn = new Map<string, number>()

/** What a red suite has kept from running, `step: command`; one that fell without a summary is among them. */
function unreached({ step, code }: StepResult, commands: readonly ScriptCommand[] | undefined): string[] {
  if (code === 0 || commands === undefined) return []
  const from = goneOn.get(step)
  const rest = commands.slice(from)
  const at = stoppedAt(from === undefined ? step : `${step}:rest`, rest)
  return rest.slice(Math.max(at + 1, 1)).map(({ text }) => `${step}: ${text}`)
}

/** The files of the failed tests once more, alone, then the commands the failure kept from running. Whole files: a test may need what
 *  the one before it did. */
async function retry(first: StepResult, commands: readonly ScriptCommand[]): Promise<StepResult> {
  const { step, failed = 0, fails = [] } = first
  const at = stoppedAt(step, commands)
  const { text, runner } = commands[at] ?? {}
  if (text === undefined || runner === undefined) return first
  const files = onlyFiles(runner, new Set(fails.map(fileOf)))
  const again = await runCommands(`${step}:retry`, [[text, ...files.map(quoted)].join(' ')])
  const ran = (again.passed ?? 0) + (again.failed ?? 0)
  if (ran === 0) console.log('    второй раз эти тесты не нашлись: их файлы набор не берёт')
  if (ran < failed || (again.code !== 0 && !isRetryable(again))) return first
  const result = joined(first, again)
  for (const name of result.flaky ?? []) console.log(`    прошёл со второго раза: ${name}`)
  if (result.code !== 0) return result
  const rest = commands.slice(at + 1).map((command) => command.text)
  if (rest.length === 0) return result
  goneOn.set(step, at + 1)
  const last = await runCommands(`${step}:rest`, rest)
  return {
    ...result,
    code: last.code,
    seconds: result.seconds + last.seconds,
    passed: (result.passed ?? 0) + (last.passed ?? 0),
    failed: last.failed ?? 0,
    skipped: (result.skipped ?? 0) + (last.skipped ?? 0),
    skips: [...(result.skips ?? []), ...(last.skips ?? [])],
    fails: last.fails ?? [],
  }
}

/** One test that depends on luck must not hide behind another trouble: with anything else red there is nothing to save. */
async function retryRed(steps: StepResult[], suites: Plan['suites']): Promise<void> {
  const red = steps.filter(({ code }) => code !== 0)
  if (!red.every((result) => suites.has(result.step) && isRetryable(result))) return
  /* oxlint-disable-next-line no-await-in-loop -- alone means alone */
  for (const first of red) steps[steps.indexOf(first)] = await retry(first, suites.get(first.step)!)
}

/** This command holds the test stand, not the suite: with the suite it would stop, and the next one would start it again. */
async function raiseStand(loadStack: () => Promise<TestStack>): Promise<StepResult> {
  const from = performance.now()
  let trouble = ''
  try {
    await (await loadStack()).assertFresh()
  } catch (error) {
    trouble = String(error)
  }
  const seconds = (performance.now() - from) / 1_000
  return report({ step: 'test:server', code: trouble === '' ? 0 : 1, seconds }, trouble)
}

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trimEnd()
const isDirty = (): boolean => git('status', '--porcelain') !== ''

/** What is missing from this copy of the project although git tracks it. */
/* A copy on another machine never has everything, and there a script tells this apart from red. */
const EXIT_CODES = { green: 0, red: 1, incomplete: 3 } as const

function missingFiles(): string[] {
  /* The lane takes a snapshot to another machine: the documents are not in its HEAD either, so git does not
     see them as missing. Only the number of the real commit reveals that it is a snapshot. */
  const { LANE_SOURCE_COMMIT } = process.env
  if (LANE_SOURCE_COMMIT && LANE_SOURCE_COMMIT !== git('rev-parse', 'HEAD')) {
    return ['документы и другое, что дорожка не возит на эту машину']
  }
  return git('ls-files', '--deleted', '-z').split('\0').filter(Boolean)
}

interface Plan extends CheckSteps {
  /** Red tests get a second try. */
  isRetrying: boolean
  needsNuxt: boolean
  /** Commands of the suites of tests. */
  suites: ReadonlyMap<string, readonly ScriptCommand[]>
}

function readPlan(isFull: boolean, isRetrying: boolean, but: readonly string[]): Plan {
  const manifest: Manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  const { scripts = {}, 'nuxt-stack': { check: own = [] } = {} } = manifest
  const { fast, heavy } = checkSteps(scripts, own, but)
  /* A slip of the pen would leave a step out on both machines. */
  const all = checkSteps(scripts, own)
  const strange = but.filter((step) => ![...all.fast, ...all.heavy].includes(step))
  if (strange.length > 0) throw new Error(`--but: такого шага нет: ${strange.join(', ')}`)
  const unknown = fast.filter((step) => !(step in scripts))
  if (unknown.length > 0)
    throw new Error(`package.json: nuxt-stack.check зовёт ${unknown.join(', ')}, а в scripts такого нет`)
  if (fast.length === 0) throw new Error('package.json: в scripts нет ни одной проверки')
  const calling = (command: RegExp): string[] =>
    fast.filter((step) => command.test(expandScripts(`bun run ${step}`, scripts, own)))
  const preparing = calling(/\bnuxt prepare\b/u)
  if (preparing.length > 0) {
    throw new Error(
      `package.json: в ${preparing.join(', ')} замените «bun --bun nuxt prepare» на «nuxt-stack prepare»: проверки идут разом, и .nuxt исчезал бы из-под соседних`,
    )
  }
  const suites = new Map<string, ScriptCommand[]>()
  for (const step of [...fast, ...heavy]) {
    const commands = suiteCommands(step, scripts[step]!, (command) => expandScripts(command, scripts, own))
    if (commands !== undefined) suites.set(step, commands)
  }
  const needsNuxt = calling(/\bnuxt-stack prepare\b/u).length > 0
  return { fast, heavy: isFull ? heavy : [], needsNuxt, isRetrying, suites }
}

async function execute(
  { fast, heavy, needsNuxt, isRetrying, suites }: Plan,
  loadStack: () => Promise<TestStack>,
): Promise<StepResult[]> {
  const steps: StepResult[] = []
  const isGreen = (): boolean => steps.every(({ code }) => code === 0)
  if (needsNuxt) {
    /* Once and before all: lint, types and component tests all read `.nuxt`. */
    steps.push(await run('prepare', [fileURLToPath(new URL('./index.ts', import.meta.url)), 'prepare']))
    /* It is not touched again until the check ends: an edit midway would make it vanish from under neighboring steps. */
    process.env.NUXT_STACK_PREPARED = process.cwd()
  }
  if (isGreen()) {
    const started = new Map<string, Promise<StepResult>>()
    /* Both write the scripts of the components into one cache, and on a cold one they delete it from under each other. */
    const runFast = async (step: string): Promise<StepResult> => {
      if (step === 'lint:vue') await started.get('typecheck')
      return run(step)
    }
    for (const step of fast) started.set(step, runFast(step))
    steps.push(...(await Promise.all(started.values())))
    if (isRetrying) await retryRed(steps, suites)
  }
  if (isGreen() && heavy.length > 0 && existsSync('test/stack.ts')) steps.push(await raiseStand(loadStack))
  if (!isGreen()) return steps
  /* oxlint-disable-next-line no-await-in-loop -- the suites share one database */
  for (const step of heavy) steps.push(await run(step))
  if (isRetrying) await retryRed(steps, suites)
  return steps
}

export async function main(args: readonly string[], loadStack: () => Promise<TestStack>): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: { full: { type: 'boolean' }, retry: { type: 'boolean' }, but: { type: 'string' } },
    allowPositionals: true,
  })
  if (positionals.length > 0) throw new Error(`непонятные аргументы: ${positionals.join(' ')}`)
  const but = butOf(values.but)
  const plan = readPlan(values.full ?? false, values.retry ?? false, but)

  const startedAt = performance.now()
  const commit = process.env.LANE_SOURCE_COMMIT || git('rev-parse', 'HEAD')
  /* Only the format is green for what is not there, and it is checked elsewhere. */
  const missing = but.includes('fmt:check') ? [] : missingFiles()
  const wasDirty = isDirty()
  mkdirSync(LOGS, { recursive: true })
  /* An interrupted run leaves no result, and the previous one would pass for it. */
  rmSync(RESULT, { force: true })
  forgetMeasured()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => void interrupt())

  const steps = await execute(plan, loadStack)
  /* Edits made while the check was running also mean it is not a clean commit. */
  const dirty = wasDirty || isDirty()
  const red = steps.filter(({ code }) => code !== 0).map(({ step }) => step)
  const notRun = [
    ...[...plan.fast, ...plan.heavy].filter((name) => steps.every(({ step }) => step !== name)),
    ...steps.flatMap((result) => unreached(result, plan.suites.get(result.step))),
  ]
  const outcome = red.length > 0 ? 'red' : missing.length > 0 ? 'incomplete' : 'green'
  const result = { outcome, commit, dirty, missing, notRun, elsewhere: but, steps, firstScreen: readMeasured() }
  writeFileSync(RESULT, `${JSON.stringify(result, null, 2)}\n`)

  const tests = steps.reduce((sum, { passed = 0, failed = 0 }) => sum + passed + failed, 0)
  const skipped = steps.reduce((sum, step) => sum + (step.skipped ?? 0), 0)
  const flaky = steps.reduce((sum, step) => sum + (step.flaky?.length ?? 0), 0)
  const facts = [
    `проверок ${steps.length}`,
    tests > 0 && `тестов ${tests}`,
    flaky > 0 && `со второго раза ${flaky} (имена в ${RESULT})`,
    skipped > 0 && `пропущено ${skipped} (имена в ${RESULT})`,
    notRun.length > 0 && `не запускались ${notRun.join(' и ')}`,
    but.length > 0 && `проверяются отдельно ${but.join(' и ')}`,
    `${((performance.now() - startedAt) / 1_000).toFixed(0)} с`,
    `коммит ${commit.slice(0, 7)}${dirty ? ' и незакоммиченное' : ''}`,
  ].filter(Boolean)
  const gap = `${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` и ещё ${missing.length - 3}` : ''}`
  if (missing.length > 0) {
    console.log(
      '○ Проверено то, что лежит на диске. Удалили сами — git rm. Не приехало на эту машину — повторите bun run fmt:check там, где лежит весь чекаут',
    )
  }
  const verdict = {
    green: 'ЗЕЛЕНО',
    red: `КРАСНО: ${red.join(', ')}`,
    incomplete: `ПРОВЕРЕНО НЕ ВСЁ, здесь нет: ${gap}`,
  }
  console.log(`${verdict[outcome]} — ${facts.join(', ')}`)
  process.exit(EXIT_CODES[outcome])
}
