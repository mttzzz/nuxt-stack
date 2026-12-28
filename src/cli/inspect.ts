import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { applyEnvTestFallback } from '../test/env.ts'
import { KNOWN_FILE, newOf, type Report, REPORTS } from '../test/inspect/findings.ts'
import { axeCode } from '../test/inspect/page.ts'
import { limits, within } from '../test/inspect/wait.ts'
import { type PagesOptions, walk } from '../test/inspect/walk.ts'

const PAGES = 'test/pages.ts'

async function loadPages(): Promise<PagesOptions<unknown>> {
  if (!existsSync(PAGES)) throw new Error(`Нет ${PAGES}: опишите в нём страницы — export default definePages({ … })`)
  const { default: pages }: { default?: PagesOptions<unknown> } = await import(resolve(PAGES))
  if (pages === undefined) throw new Error(`${PAGES}: нет default-экспорта с definePages({ … })`)
  return pages
}

function print({ pages, causes, failures, stale, untried = [], notes = [] }: Report, isUpdate: boolean): void {
  const fresh = newOf(causes)
  const lines = [`\nСтраниц ${pages}, находок ${causes.length}, новых ${fresh.length} — ${REPORTS}/pages.json`]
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

/** `nuxt-stack inspect`: code 1 means there are new findings or not everything was inspected. */
export async function main(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { quick: { type: 'boolean' }, only: { type: 'string' }, update: { type: 'boolean' } },
  })
  const { quick: isQuick = false, only, update: isUpdate = false } = values
  applyEnvTestFallback()
  const pages = await loadPages()
  await pages.stack.assertReady()
  if (pages.seed !== undefined) await within(limits.walkMs(0), pages.seed(), 'seed')
  if ((await axeCode()) === undefined) console.log('Контраст и имена не проверяются: их считает axe-core, а его нет')
  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch()
  const report = await walk(browser, pages, { isQuick, only, isUpdate, log: (line) => console.log(line) })
  print(report, isUpdate)
  /* The seed's database connections would keep the process open, and the browser shuts down together with it. */
  process.exit((newOf(report.causes).length > 0 && !isUpdate) || report.failures.length > 0 ? 1 : 0)
}
