import type { Page } from 'playwright-core'

/* Whether the session read went out together with the HTML. The test holds back the page code:
   the app's own request starts only after it. */

/** The HTML is parsed and inline scripts have run, but the page code has not executed yet. */
export async function afterHtml(page: Page): Promise<void> {
  await page.waitForFunction(() => document.readyState === 'interactive')
}

/** Whether the first read started before the code arrived; `code` is a part of its address. */
export async function isReadBeforeCode(page: Page, code: string): Promise<boolean> {
  const times = await page.waitForFunction((part) => {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    const read = entries.find(({ name }) => name.endsWith('/get-session'))
    const arrivals = entries.filter(({ name }) => name.includes(part)).map(({ responseEnd }) => responseEnd)
    /* The entry appears once the response has arrived. */
    return read && { asked: read.startTime, arrived: Math.min(...arrivals) }
  }, code)
  const { asked, arrived } = (await times.jsonValue())!
  return asked < arrived
}
