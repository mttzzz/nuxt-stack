/* Bridge to the code that runs on the page. */
import { fileURLToPath } from 'node:url'

// @ts-ignore: a project without Playwright does not have the module
import type * as playwright from '@playwright/test'

import type { PageApi } from './browser/api.ts'

const ENTRY = fileURLToPath(new URL('./browser/index.ts', import.meta.url))

async function build(): Promise<string> {
  const { success, logs, outputs } = await Bun.build({ entrypoints: [ENTRY], target: 'browser', format: 'iife' })
  if (!success) throw new AggregateError(logs, 'код осмотра страницы не собрался')
  return outputs[0]!.text()
}

let built: Promise<string> | undefined

/** The inspection code as a single script: the code for the page is ordinary modules, so it is bundled, once per process. */
export const browserCode = (): Promise<string> => (built ??= build())

let axe: Promise<string> | undefined

/** The project's `axe-core`; if not installed, `undefined`, and then nobody checks contrast and names. */
export async function axeCode(): Promise<string | undefined> {
  try {
    axe ??= Bun.file(fileURLToPath(import.meta.resolve('axe-core/axe.min.js'))).text()
    return await axe
  } catch {
    return undefined
  }
}

const GONE = 'the inspection code is not on the page'

/** The work with a page that may go elsewhere in the middle of it: then the new one is asked. */
async function persist<Result>(page: playwright.Page, work: () => Promise<Result>, attemptsLeft = 2): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    const isGone = String(error).includes(GONE)
    if (attemptsLeft === 0 || !(isGone || /Execution context was destroyed/u.test(String(error)))) throw error
    await page.waitForLoadState('domcontentloaded')
    if (isGone) await prepare(page)
    return persist(page, work, attemptsLeft - 1)
  }
}

/** Puts the inspection code onto the open page; it is gone after navigation, and `call` puts it there again. */
export async function prepare(page: playwright.Page): Promise<void> {
  const code = await browserCode()
  await persist(page, async () => {
    const isOpen = await page.evaluate(() => Boolean(globalThis.document.body))
    if (!isOpen) throw new Error('страница не успела открыться, осматривать нечего')
    await page.evaluate(code)
  })
}

/** Calls a function from `PageApi` on the page. */
export async function call<Name extends keyof PageApi>(
  page: playwright.Page,
  name: Name,
  ...args: Parameters<PageApi[Name]>
): Promise<Awaited<ReturnType<PageApi[Name]>>> {
  const answer: Promise<unknown> = persist(page, () =>
    page.evaluate(
      ([method, parameters, gone]: [string, unknown[], string]) => {
        const { nuxtStackInspect: api }: { nuxtStackInspect?: Record<string, (...values: unknown[]) => unknown> } =
          globalThis as object
        if (api === undefined) throw new Error(gone)
        return api[method]!(...parameters)
      },
      [name, args, GONE] as [string, unknown[], string],
    ),
  )
  return answer as Promise<Awaited<ReturnType<PageApi[Name]>>>
}
