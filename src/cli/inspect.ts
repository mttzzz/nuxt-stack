import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { applyEnvTestFallback } from '../test/env.ts'
import { KNOWN_FILE, newOf, type Report, REPORTS } from '../test/inspect/findings.ts'
import { axeCode } from '../test/inspect/page.ts'
import { limits, within } from '../test/inspect/wait.ts'
import { type PagesOptions, walk } from '../test/inspect/walk.ts'
import { MacError, macPlace } from '../test/ios/mac.ts'

const PAGES = 'test/pages.ts'

async function loadPages(): Promise<PagesOptions<unknown>> {
  if (!existsSync(PAGES)) throw new Error(`Нет ${PAGES}: опишите в нём страницы — export default definePages({ … })`)
  const { default: pages }: { default?: PagesOptions<unknown> } = await import(resolve(PAGES))
  if (pages === undefined) throw new Error(`${PAGES}: нет default-экспорта с definePages({ … })`)
  return pages
}

function print(
  { pages, causes, failures, stale, untried = [], notes = [] }: Report,
  { isUpdate, file }: { isUpdate: boolean; file: string },
): void {
  const fresh = newOf(causes)
  const lines = [`\nСтраниц ${pages}, находок ${causes.length}, новых ${fresh.length} — ${REPORTS}/${file}`]
  for (const { text, weight, pages: where, look, picture } of fresh) {
    const places = `${where.slice(0, 3).join(', ')}${where.length > 3 ? ` и ещё ${where.length - 3}` : ''}`
    lines.push(`- ${text} (мест ${weight}: ${places})`, `  ${look}`, ...(picture ? [`  ${picture}`] : []))
  }
  lines.push(...failures.map((failure) => `! не осмотрено — ${failure}`))
  if (untried.length > 0)
    lines.push(`Проверять было нечего: ${untried.join(', ')}. Есть на портале — значит, осмотр этого не узнал`)
  if (notes.length > 0) lines.push('О живых данных, не находки:', ...notes.map((note) => `- ${note}`))
  if (stale.length > 0)
    lines.push(`Больше не встречаются, уберите из ${KNOWN_FILE}:`, ...stale.map((key) => `- ${key}`))
  if (isUpdate) lines.push(`Записано в ${KNOWN_FILE}: впишите причины новым записям`)
  else if (fresh.length > 0) lines.push(`Почините или впишите в ${KNOWN_FILE} с причиной; вписать все разом — --update`)
  console.log(lines.join('\n'))
}

const isRed = ({ causes, failures }: Report, isUpdate: boolean): boolean =>
  (newOf(causes).length > 0 && !isUpdate) || failures.length > 0

/** Of a walk that could not be made at all: neither green nor a finding. */
const NOT_CHECKED = 2

const nothing = async (): Promise<void> => {}

/* The walk on devices with iOS. The Mac is asked for before the stand: without it there is nothing to build a stand for. */
async function inspectHeld(only: string | undefined, isUpdate: boolean): Promise<never> {
  const place = macPlace()
  if (Array.isArray(place)) {
    console.error(`Не проверено: нет Mac с симулятором iOS. Назовите его в ${place.join(', ')} (docs/inspect.md)`)
    process.exit(NOT_CHECKED)
  }
  const pages = await loadPages()
  await pages.stack.assertReady()
  if (pages.seed !== undefined) await within(limits.walkMs(0), pages.seed(), 'seed')
  const { chromium } = await import('@playwright/test')
  const { walkHeld } = await import('../test/inspect/ios/walk.ts')
  const browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false })
  /* Cut off, it still gives the Mac back and leaves no device running there. */
  let giveBack = nothing
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void giveBack().finally(() => process.exit(NOT_CHECKED)))
  }
  try {
    const report = await walkHeld(browser, pages, place, {
      only,
      isUpdate,
      log: (line) => console.log(line),
      onOpen: (back) => (giveBack = back),
    })
    print(report, { isUpdate, file: 'ios.json' })
    process.exit(isRed(report, isUpdate) ? 1 : 0)
  } catch (error) {
    if (!(error instanceof MacError)) throw error
    console.error(`Не проверено: ${error.message}`)
    process.exit(NOT_CHECKED)
  }
}

/** `nuxt-stack inspect`: code 1 means there are new findings or not everything was inspected; with `--ios` 2 is a walk that was not made. */
export async function main(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      ios: { type: 'boolean' },
      quick: { type: 'boolean' },
      only: { type: 'string' },
      update: { type: 'boolean' },
    },
  })
  const { quick: isQuick = false, only, update: isUpdate = false } = values
  applyEnvTestFallback()
  if (values.ios) await inspectHeld(only, isUpdate)
  const pages = await loadPages()
  await pages.stack.assertReady()
  if (pages.seed !== undefined) await within(limits.walkMs(0), pages.seed(), 'seed')
  if ((await axeCode()) === undefined) console.log('Контраст и имена не проверяются: их считает axe-core, а его нет')
  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch()
  const report = await walk(browser, pages, { isQuick, only, isUpdate, log: (line) => console.log(line) })
  print(report, { isUpdate, file: 'pages.json' })
  /* The seed's database connections would keep the process open, and the browser shuts down together with it. */
  process.exit(isRed(report, isUpdate) ? 1 : 0)
}
