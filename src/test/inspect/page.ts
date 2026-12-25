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

/** Puts the inspection code onto the open page; it is gone after navigation and has to be put there again. */
export async function prepare(page: playwright.Page): Promise<void> {
  const isOpen = await page.evaluate(() => Boolean(globalThis.document.body))
  if (!isOpen) throw new Error('страница не успела открыться, осматривать нечего')
  await page.evaluate(await browserCode())
}

/** Calls a function from `PageApi` on the page. */
export async function call<Name extends keyof PageApi>(
  page: playwright.Page,
  name: Name,
  ...args: Parameters<PageApi[Name]>
): Promise<Awaited<ReturnType<PageApi[Name]>>> {
  const ask = (): Promise<unknown> =>
    page.evaluate(
      ([method, parameters]: [string, unknown[]]) => {
        const { nuxtStackInspect: api }: { nuxtStackInspect?: Record<string, (...values: unknown[]) => unknown> } =
          globalThis as object
        return api![method]!(...parameters)
      },
      [name, args] as [string, unknown[]],
    )
  const answer = ask().catch(async (error: unknown) => {
    /* A click navigated away from the page in the middle of the question: the new page will answer. */
    if (!/Execution context was destroyed/u.test(String(error))) throw error
    await page.waitForLoadState('domcontentloaded')
    return ask()
  })
  return answer as Promise<Awaited<ReturnType<PageApi[Name]>>>
}
