import type { Page } from 'playwright-core'

/* Клиент SDK берётся там, где его держит сам SDK: импорт `@sentry/vue` в коде фикстуры положил бы SDK в первый файл страницы. */
const CLIENT = '(globalThis.__SENTRY__?.[globalThis.__SENTRY__.version]?.defaultCurrentScope?.getClient())'

/** SDK загружен и забрал всё, что копилось до него. На странице, где Sentry молчит, ждать нечего. */
export async function sdkReady(page: Page): Promise<void> {
  await page.waitForFunction(`globalThis.__nuxtStackSentry === undefined || ${CLIENT} !== undefined`)
}

/** SDK, если он есть, отправил всё, что поймал. */
export async function flushSdk(page: Page): Promise<void> {
  await page.evaluate(`${CLIENT}?.flush(5000)`)
}

/** Сценарий из кода приложения (fixtures/app/app/scenarios.ts): кадры ошибки — в его чанке. */
export async function play(page: Page, scenario: string): Promise<void> {
  await page.evaluate(`play('${scenario}')`)
}
