/* THE TEST STAND MEASURES THE PAGE WHERE A TEST STOPPED: scenarios bring it to states that the page crawl does not reach. */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// @ts-ignore: a project without Playwright does not have the module
import type * as playwright from '@playwright/test'

import type { Finding } from './browser/api.ts'
import {
  causesOf,
  KNOWN_FILE,
  newOf,
  readKnown,
  reportOf,
  REPORTS,
  type Seen,
  updateKnown,
  writeJson,
} from './findings.ts'
import { pageOf } from './keys.ts'
import { call, prepare } from './page.ts'
import { within } from './wait.ts'

const PHONE = { width: 390, height: 844 }
/** A page that does not respond holds up a test no longer than this. */
const LIMIT_MS = 2_000
/** A frame or two: the page reacts to the new width and to the end of animations. */
const FRAME_MS = 50
const SETTLE_MS = 200

/* One line per test: the main process of the run combines them. */
interface TestRecord {
  pages: number
  failures: string[]
  seen: Seen[]
}

/* A Playwright worker is a separate process, tests in it run one at a time. */
const open = new Set<playwright.BrowserContext>()
const quiet = new WeakSet<playwright.BrowserContext>()
let test: playwright.TestInfo | undefined
let record: TestRecord = { pages: 0, failures: [], seen: [] }

/** The page is being measured: whatever it says meanwhile was not caused by the test. */
export const isMeasured = (context: playwright.BrowserContext): boolean => quiet.has(context)

const lookAgain = ({ file, line }: playwright.TestInfo): string =>
  `bun --bun playwright test ${relative(process.cwd(), file)}:${String(line)}`

/** Does the work with the page and never fails the test: if it did not work out, a line in the report and `false`. */
async function attempt(page: playwright.Page, work: () => Promise<void>): Promise<boolean> {
  try {
    await within(LIMIT_MS, work())
    return true
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0]! : String(error)
    record.failures.push(`${new URL(page.url()).pathname}: ${reason}`)
    return false
  }
}

/* A finding is what is still on screen a quarter of a second later: the page may not have caught up with the test's last action. */
async function steadyFindings(page: playwright.Page): Promise<Finding[]> {
  const measure = async (): Promise<Finding[]> => {
    await call(page, 'finishAnimations')
    await delay(FRAME_MS)
    return call(page, 'measure', 'test')
  }
  const found = await measure()
  if (found.length === 0) return found
  await delay(SETTLE_MS)
  const still = new Set((await measure()).map(({ rule, kind }) => `${rule} | ${kind}`))
  return found.filter(({ rule, kind }) => still.has(`${rule} | ${kind}`))
}

async function measurePage(page: playwright.Page, look: string, isLast: boolean): Promise<void> {
  const route = pageOf(await call(page, 'route'))
  const measure = async (step: string): Promise<void> => {
    const found = await steadyFindings(page)
    record.seen.push(...found.map((finding) => ({ ...finding, page: route, step, look })))
  }
  const size = page.viewportSize()
  await measure(size === null ? 'окно' : `${size.width} px`)
  record.pages += 1
  /* Almost everything breaks on a phone, while scenarios run on desktop. */
  if (!isLast || size === null || size.width < 640) return
  await page.setViewportSize(PHONE)
  await delay(FRAME_MS)
  await measure(`${PHONE.width} px`)
}

async function measureContext(context: playwright.BrowserContext, { isLast }: { isLast: boolean }): Promise<void> {
  /* A failed test stopped at a random point: it gets fixed first. */
  if (test?.status !== 'passed') return
  const look = lookAgain(test)
  const pages = context.pages().filter((page: playwright.Page) => /^https?:/u.test(page.url()))
  /* The page's answer arrives after everything it said earlier: it separates what the test caused from what the measurement causes. */
  const answered = await Promise.all(pages.map((page: playwright.Page) => attempt(page, () => prepare(page))))
  quiet.add(context)
  for (const [index, page] of pages.entries()) {
    if (answered[index]) await attempt(page, () => measurePage(page, look, isLast))
  }
  if (!isLast) quiet.delete(context)
}

/** Measures a context's pages before it closes; one still open after the test — at the end of each test, without changing its size. */
export function measureBeforeClose(context: playwright.BrowserContext): void {
  open.add(context)
  context.on('close', () => open.delete(context))
  const close = context.close.bind(context)
  context.close = async (options?: { reason?: string }) => {
    if (open.has(context)) await measureContext(context, { isLast: true })
    open.delete(context)
    await close(options)
  }
}

const RUN_DIRECTORY = (runner: number): string => join(REPORTS, `e2e-${runner}`)
const isUpdating = ({ config }: playwright.TestInfo): boolean => ['all', 'changed'].includes(config.updateSnapshots)

export function startTest(info: playwright.TestInfo): void {
  test = info
  record = { pages: 0, failures: [], seen: [] }
}

/** Test result; a string means new findings it must fail on. */
export async function finishTest(info: playwright.TestInfo): Promise<string | undefined> {
  for (const context of open) await measureContext(context, { isLast: false })
  test = undefined
  if (record.pages === 0 && record.failures.length === 0) return undefined
  const directory = RUN_DIRECTORY(process.ppid)
  mkdirSync(directory, { recursive: true })
  appendFileSync(join(directory, `${process.pid}.jsonl`), `${JSON.stringify(record)}\n`)
  const known = readKnown()
  if (known === undefined || isUpdating(info)) return undefined
  const fresh = newOf(causesOf(record.seen, known))
  if (fresh.length === 0) return undefined
  const list = fresh.map(
    ({ key, text }) => `- ${text}\n  ${key}${key in known ? ' — в файле есть, но без причины' : ''}`,
  )
  return `Осмотр страницы в конце теста нашёл новое:\n${list.join('\n')}\nПочините или впишите в ${KNOWN_FILE} с причиной`
}

/* Run options that do not narrow the run: with any other one, some findings were simply not encountered. */
const SWITCH = /^(?:-u|--(?:update-snapshots|quiet))(?:=|$)/u
const SETTING = /^(?:-[cj]|--(?:config|workers|reporter|timeout|retries|output|trace))$/u

function isWholeRun(code: number): boolean {
  const args = process.argv.slice(process.argv.indexOf('test') + 1)
  return (
    code === 0 &&
    args.every((arg, index) => {
      const name = arg.split('=')[0]!
      return SWITCH.test(arg) || SETTING.test(name) || SETTING.test(args[index - 1] ?? '')
    })
  )
}

function summarize(code: number): void {
  const directory = RUN_DIRECTORY(process.pid)
  if (!existsSync(directory)) return
  const records: TestRecord[] = readdirSync(directory).flatMap((name) =>
    readFileSync(join(directory, name), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
  )
  rmSync(directory, { recursive: true, force: true })
  const seen = records.flatMap((one) => one.seen)
  const known = readKnown()
  const isComplete = isWholeRun(code)
  const report = reportOf(seen, known ?? {}, {
    by: 'e2e',
    isComplete,
    pages: records.reduce((sum, { pages }) => sum + pages, 0),
    failures: records.flatMap(({ failures }) => failures),
  })
  writeJson(join(REPORTS, 'e2e.json'), report)
  /* Without the file, this switch is for updating snapshots, not findings. */
  if (known !== undefined && process.argv.some((arg) => /^(?:-u|--update-snapshots)\b/u.test(arg))) {
    updateKnown(seen, known, { by: 'e2e', isComplete })
  }

  const fresh = newOf(report.causes).length
  const lines = [
    `Осмотр страниц в конце тестов: страниц ${report.pages}, находок ${report.causes.length}, новых ${fresh} — ${REPORTS}/e2e.json`,
  ]
  if (known === undefined && fresh > 0) {
    lines.push(
      `Тесты на них не падают, пока нет ${KNOWN_FILE}: заведите его с «{}» и впишите их через --update-snapshots`,
    )
  }
  if (report.failures.length > 0) lines.push(`Не осмотрено: ${report.failures.length}, первая — ${report.failures[0]}`)
  if (report.stale.length > 0) {
    lines.push(`Больше не встречаются, уберите из ${KNOWN_FILE}:`, ...report.stale.map((key) => `- ${key}`))
  }
  console.log(`\n${lines.join('\n')}`)
}

let isSummaryPlanned = false

/** The main process of the run reads test files too, and it exits last: so it combines the workers' results. */
export function summarizeAtExit(): void {
  if (isSummaryPlanned || process.env.TEST_WORKER_INDEX !== undefined) return
  isSummaryPlanned = true
  /* Process ids repeat in a pod: the lines of an interrupted run would end up in this one. */
  rmSync(RUN_DIRECTORY(process.pid), { recursive: true, force: true })
  process.once('exit', summarize)
}
