import type { Page } from 'playwright-core'

/** A scenario from the application code (fixtures/app/app/scenarios.ts): the error frames are in its chunk. */
export async function play(page: Page, scenario: string): Promise<void> {
  await page.evaluate(`play('${scenario}')`)
}
