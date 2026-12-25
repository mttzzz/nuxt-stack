import type { Page } from 'playwright-core'

/* The SDK client is read from where the SDK itself keeps it:
   importing `@sentry/vue` in the fixture code would put the SDK into the first file of the page. */
const CLIENT = '(globalThis.__SENTRY__?.[globalThis.__SENTRY__.version]?.defaultCurrentScope?.getClient())'

/** The SDK has loaded and picked up everything queued before it. On a page where Sentry is silent there is nothing to wait for. */
export async function sdkReady(page: Page): Promise<void> {
  await page.waitForFunction(`globalThis.__nuxtStackSentry === undefined || ${CLIENT} !== undefined`)
}

/** The SDK, if present, has sent everything it caught. */
export async function flushSdk(page: Page): Promise<void> {
  await page.evaluate(`${CLIENT}?.flush(5000)`)
}

/** A scenario from the application code (fixtures/app/app/scenarios.ts): the error frames are in its chunk. */
export async function play(page: Page, scenario: string): Promise<void> {
  await page.evaluate(`play('${scenario}')`)
}
