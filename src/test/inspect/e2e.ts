/* СТРАНИЦУ, НА КОТОРОЙ ТЕСТ ОСТАНОВИЛСЯ, МЕРЯЕТ СТЕНД: сценарии доводят её до состояний, куда обход страниц не попадает. */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// @ts-ignore: у проекта без Playwright модуля нет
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
/** Страница, которая не отвечает, держит тест не дольше. */
const LIMIT_MS = 2_000
/** Кадр-другой: страница отвечает на новую ширину и на конец анимаций. */
const FRAME_MS = 50
const SETTLE_MS = 200

/* Одна строка на тест: сводит их главный процесс прогона. */
interface TestRecord {
  pages: number
  failures: string[]
  seen: Seen[]
}

/* Воркер Playwright — свой процесс, тесты в нём идут по одному. */
const open = new Set<playwright.BrowserContext>()
const quiet = new WeakSet<playwright.BrowserContext>()
let test: playwright.TestInfo | undefined
let record: TestRecord = { pages: 0, failures: [], seen: [] }

/** Страница под замером: что она при этом скажет, вызвал не тест. */
export const isMeasured = (context: playwright.BrowserContext): boolean => quiet.has(context)

const lookAgain = ({ file, line }: playwright.TestInfo): string =>
  `bun --bun playwright test ${relative(process.cwd(), file)}:${String(line)}`

/** Делает дело со страницей и никогда не роняет тест: не вышло — строка в отчёте и `false`. */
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

/* Находка — то, что на экране и через четверть секунды: страница могла не успеть за последним действием теста. */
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
  /* Почти всё ломается на телефоне, а сценарии идут на компьютере. */
  if (!isLast || size === null || size.width < 640) return
  await page.setViewportSize(PHONE)
  await delay(FRAME_MS)
  await measure(`${PHONE.width} px`)
}

async function measureContext(context: playwright.BrowserContext, { isLast }: { isLast: boolean }): Promise<void> {
  /* Упавший тест остановился где попало: сперва чинят его. */
  if (test?.status !== 'passed') return
  const look = lookAgain(test)
  const pages = context.pages().filter((page: playwright.Page) => /^https?:/u.test(page.url()))
  /* Ответ страницы приходит после всего, что она сказала раньше: своё от чужого отделяет он. */
  const answered = await Promise.all(pages.map((page: playwright.Page) => attempt(page, () => prepare(page))))
  quiet.add(context)
  for (const [index, page] of pages.entries()) {
    if (answered[index]) await attempt(page, () => measurePage(page, look, isLast))
  }
  if (!isLast) quiet.delete(context)
}

/** Меряет страницы контекста перед его закрытием; открытый и после теста — в конце каждого, не меняя ему размера. */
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

/** Итог теста; строка — новые находки, на которых он должен упасть. */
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

/* Настройки прогона, которые не сужают его: с любой другой часть находок просто не встретилась. */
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
  /* Без файла этим переключателем обновляют снимки, а не находки. */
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

/** Файлы тестов читает и главный процесс прогона, а выходит он последним: он и сводит итог воркеров. */
export function summarizeAtExit(): void {
  if (isSummaryPlanned || process.env.TEST_WORKER_INDEX !== undefined) return
  isSummaryPlanned = true
  /* Номера процессов в поде повторяются: строки оборванного прогона достались бы этому. */
  rmSync(RUN_DIRECTORY(process.pid), { recursive: true, force: true })
  process.once('exit', summarize)
}
