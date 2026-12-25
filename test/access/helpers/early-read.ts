import type { Page } from 'playwright-core'

/* Ушло ли чтение сессии вместе с HTML. Код страницы тест придерживает: запрос самого приложения начинается только после него. */

/** HTML разобран, и встроенные скрипты отработали, а код страницы ещё не исполнялся. */
export async function afterHtml(page: Page): Promise<void> {
  await page.waitForFunction(() => document.readyState === 'interactive')
}

/** Началось ли первое чтение раньше, чем пришёл код; `code` — часть его адреса. */
export async function isReadBeforeCode(page: Page, code: string): Promise<boolean> {
  const times = await page.waitForFunction((part) => {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    const read = entries.find(({ name }) => name.endsWith('/get-session'))
    const arrivals = entries.filter(({ name }) => name.includes(part)).map(({ responseEnd }) => responseEnd)
    /* Запись появляется, когда ответ дошёл. */
    return read && { asked: read.startTime, arrived: Math.min(...arrivals) }
  }, code)
  const { asked, arrived } = (await times.jsonValue())!
  return asked < arrived
}
