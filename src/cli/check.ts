/* ВСЕ ПРОВЕРКИ ПРОЕКТА ОДНОЙ КОМАНДОЙ. Независимые идут разом, и видны все ошибки, а не первая; тяжёлые начинаются только на зелёных быстрых.
   Последняя строка — итог для человека, `.tmp/check/result.json` — он же для программы. Код 0 — только когда проверено всё: чего в этой копии
   проекта нет, то названо. */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import type { TestStack } from '../test/stack/index.ts'
import { type CheckSteps, checkSteps, expandScripts } from './check-steps.ts'

const LOGS = '.tmp/check'
const RESULT = `${LOGS}/result.json`
const TAIL_LINES = 60
const GRACE_MS = 3_000

interface Manifest {
  scripts?: Record<string, string>
  'nuxt-stack'?: { check?: string[] }
}

interface TestCounts {
  passed: number
  failed: number
  skipped: number
  /** Имена пропущенных, у Playwright — с причиной. Пусто, если их прячет сам скрипт: `--only-failures`. */
  skips: string[]
}

interface StepResult extends Partial<TestCounts> {
  step: string
  code: number
  seconds: number
}

/** Итоги наборов, как их печатает `bun test`. Строка «Ran …» отличает их от похожего текста, который вывели сами тесты. */
function countTests(output: string): Partial<TestCounts> {
  const summaries = output.match(/(?:^ *\d+ .+\n)+^Ran \d+ tests? across /gmu)
  if (summaries === null) return {}
  const total = (kind: string): number =>
    Array.from(summaries.join('\n').matchAll(new RegExp(`^ *(?<count>\\d+) ${kind}$`, 'gmu'))).reduce(
      (sum, { groups }) => sum + Number(groups?.count),
      0,
    )
  const skips: string[] = []
  let file = ''
  /* After the last file of a big run Bun lists the skipped tests once more, without their files. */
  const listed = output.replaceAll(/^\d+ tests? (?:skipped|todo):\n(?:\((?:skip|todo)\) .+\n)+/gmu, '')
  for (const line of listed.split('\n')) {
    file = /^(?<file>\S+\.[cm]?[jt]sx?):$/u.exec(line)?.groups?.file ?? file
    const name = /^\((?:skip|todo)\) (?<name>.+)$/u.exec(line)?.groups?.name
    if (name !== undefined) skips.push(`${file} › ${name}`)
  }
  return { passed: total('pass'), failed: total('fail'), skipped: total('skip') + total('todo'), skips }
}

/** Конец вывода без прошедших тестов и заголовков их файлов: в большом наборе они отодвинули бы причину за край. */
const endOf = (output: string): string =>
  output
    .replaceAll(/^(?:\((?:pass|skip|todo)\) |\$ |error: script ".+" exited with code ).*\n/gmu, '')
    .replaceAll(/^\S+\.[cm]?[jt]sx?:\n(?=\n*(?:\S+\.[cm]?[jt]sx?:\n| *\d+ pass\n|\d+ tests? failed:\n))/gmu, '')
    .replaceAll(/\n{3,}/gu, '\n\n')
    .trim()
    .split('\n')
    .slice(-TAIL_LINES)
    .join('\n')

/** Печатает строку шага, а упавшему — что случилось. */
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
  /* Кто глух к SIGTERM, погаснет силой, как только выйдем мы. */
  await Promise.race([Promise.all(Array.from(running, (child) => once(child, 'exit'))), delay(GRACE_MS)])
  console.log('ПРЕРВАНО: итога нет')
  process.exit(130)
}

/** Шаг со своим журналом; `command` — что после `bun run`. */
async function run(step: string, command: readonly string[] = [step]): Promise<StepResult> {
  const log = `${LOGS}/${step.replaceAll(/[^\w.-]/gu, '-')}.log`
  /* Новый файл, а не прежний с начала: в прежний ещё может писать соседний прогон. */
  rmSync(log, { force: true })
  const output = openSync(log, 'a')
  const from = performance.now()
  /* `--no-orphans`: вместе с шагом гаснет всё, что он запустил, пусть и в своей сессии, — от чего бы ни умерли мы сами. */
  const child = spawn(process.execPath, ['run', '--no-orphans', ...command], {
    env: {
      ...process.env,
      /* С ним `bun test` отказывает забытому `.only`, а без него зелен по одному тесту. */
      CI: '1',
      NO_COLOR: '1',
      PW_TEST_REPORTER: fileURLToPath(new URL('./check-playwright.ts', import.meta.url)),
    },
    stdio: ['ignore', output, output],
  })
  closeSync(output)
  running.add(child)
  const [code]: (number | null)[] = await once(child, 'exit')
  running.delete(child)
  /* Дальше только выход: погашенный шаг — не упавший. */
  if (isInterrupted) return new Promise(() => {})
  const text = Bun.stripANSI(readFileSync(log, 'utf8'))
  const seconds = (performance.now() - from) / 1_000
  return report({ step, code: code ?? 1, seconds, ...countTests(text) }, `${endOf(text)}\nвесь вывод: ${log}`)
}

/** Стенд держит эта команда, а не набор: с набором он гас бы, и следующий поднимал бы его заново. */
async function raiseStand(loadStack: () => Promise<TestStack>): Promise<StepResult> {
  const from = performance.now()
  let trouble = ''
  try {
    await (await loadStack()).assertReady()
  } catch (error) {
    trouble = String(error)
  }
  const seconds = (performance.now() - from) / 1_000
  return report({ step: 'test:server', code: trouble === '' ? 0 : 1, seconds }, trouble)
}

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trimEnd()
const isDirty = (): boolean => git('status', '--porcelain') !== ''

/** Чего нет в этой копии проекта, хотя git это ведёт. */
/* A copy on another machine never has everything, and there a script tells this apart from red. */
const EXIT_CODES = { green: 0, red: 1, incomplete: 3 } as const

function missingFiles(): string[] {
  /* На другую машину дорожка везёт снимок: документов нет и в его HEAD, поэтому git пропажи не видит. Выдаёт снимок только номер настоящего
     коммита. */
  const { LANE_SOURCE_COMMIT } = process.env
  if (LANE_SOURCE_COMMIT && LANE_SOURCE_COMMIT !== git('rev-parse', 'HEAD')) {
    return ['документы и другое, что дорожка не возит на эту машину']
  }
  return git('ls-files', '--deleted', '-z').split('\0').filter(Boolean)
}

interface Plan extends CheckSteps {
  needsNuxt: boolean
}

function readPlan(isFull: boolean): Plan {
  const manifest: Manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  const { scripts = {}, 'nuxt-stack': { check: own = [] } = {} } = manifest
  const { fast, heavy } = checkSteps(scripts, own)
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
  return { fast, heavy: isFull ? heavy : [], needsNuxt: calling(/\bnuxt-stack prepare\b/u).length > 0 }
}

async function execute({ fast, heavy, needsNuxt }: Plan, loadStack: () => Promise<TestStack>): Promise<StepResult[]> {
  const steps: StepResult[] = []
  const isGreen = (): boolean => steps.every(({ code }) => code === 0)
  if (needsNuxt) {
    /* Один раз и до всех: `.nuxt` читают и линт, и типы, и тесты компонентов. */
    steps.push(await run('prepare', [fileURLToPath(new URL('./index.ts', import.meta.url)), 'prepare']))
    /* До конца проверки его больше не трогают: из-за правки посреди неё он исчезал бы из-под соседних шагов. */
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
  }
  if (isGreen() && heavy.length > 0 && existsSync('test/stack.ts')) steps.push(await raiseStand(loadStack))
  if (!isGreen()) return steps
  /* oxlint-disable-next-line no-await-in-loop -- база у наборов одна */
  for (const step of heavy) steps.push(await run(step))
  return steps
}

export async function main(args: readonly string[], loadStack: () => Promise<TestStack>): Promise<void> {
  const strange = args.filter((arg) => arg !== '--full')
  if (strange.length > 0) throw new Error(`непонятные аргументы: ${strange.join(' ')}; допустимо --full`)
  const plan = readPlan(args.includes('--full'))

  const startedAt = performance.now()
  const commit = process.env.LANE_SOURCE_COMMIT || git('rev-parse', 'HEAD')
  const missing = missingFiles()
  const wasDirty = isDirty()
  mkdirSync(LOGS, { recursive: true })
  /* Прерванный прогон итога не оставляет, а прежний сошёл бы за его. */
  rmSync(RESULT, { force: true })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => void interrupt())

  const steps = await execute(plan, loadStack)
  /* Правили, пока шла проверка, — это тоже не чистый коммит. */
  const dirty = wasDirty || isDirty()
  const red = steps.filter(({ code }) => code !== 0).map(({ step }) => step)
  const notRun = [...plan.fast, ...plan.heavy].filter((name) => steps.every(({ step }) => step !== name))
  const outcome = red.length > 0 ? 'red' : missing.length > 0 ? 'incomplete' : 'green'
  writeFileSync(RESULT, `${JSON.stringify({ outcome, commit, dirty, missing, notRun, steps }, null, 2)}\n`)

  const tests = steps.reduce((sum, { passed = 0, failed = 0 }) => sum + passed + failed, 0)
  const skipped = steps.reduce((sum, step) => sum + (step.skipped ?? 0), 0)
  const facts = [
    `проверок ${steps.length}`,
    tests > 0 && `тестов ${tests}`,
    skipped > 0 && `пропущено ${skipped} (имена в ${RESULT})`,
    notRun.length > 0 && `не запускались ${notRun.join(' и ')}`,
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
