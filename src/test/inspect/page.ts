/* Мост к коду, который выполняется на странице. */
import { fileURLToPath } from 'node:url'

// @ts-ignore: у проекта без Playwright модуля нет
import type * as playwright from '@playwright/test'

import type { PageApi } from './browser/api.ts'

const ENTRY = fileURLToPath(new URL('./browser/index.ts', import.meta.url))

async function build(): Promise<string> {
  const { success, logs, outputs } = await Bun.build({ entrypoints: [ENTRY], target: 'browser', format: 'iife' })
  if (!success) throw new AggregateError(logs, 'код осмотра страницы не собрался')
  return outputs[0]!.text()
}

let built: Promise<string> | undefined

/** Код осмотра одним скриптом: на странице он обычные модули, поэтому собирается, раз на процесс. */
export const browserCode = (): Promise<string> => (built ??= build())

let axe: Promise<string> | undefined

/** `axe-core` проекта; не поставлен — `undefined`, и контраст с именами никто не считает. */
export async function axeCode(): Promise<string | undefined> {
  try {
    axe ??= Bun.file(fileURLToPath(import.meta.resolve('axe-core/axe.min.js'))).text()
    return await axe
  } catch {
    return undefined
  }
}

/** Кладёт код осмотра на открытую страницу; после перехода его нет, и класть нужно снова. */
export async function prepare(page: playwright.Page): Promise<void> {
  const isOpen = await page.evaluate(() => Boolean(globalThis.document.body))
  if (!isOpen) throw new Error('страница не успела открыться, осматривать нечего')
  await page.evaluate(await browserCode())
}

/** Зовёт на странице функцию из `PageApi`. */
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
    /* Нажатие увело со страницы посреди вопроса: ответит уже новая. */
    if (!/Execution context was destroyed/u.test(String(error))) throw error
    await page.waitForLoadState('domcontentloaded')
    return ask()
  })
  return answer as Promise<Awaited<ReturnType<PageApi[Name]>>>
}
