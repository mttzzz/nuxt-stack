import { describe, expect, test } from 'bun:test'

import { captureEvent, eventFiltersIntegration } from '@sentry/bun'

import { buildIgnoreErrors } from '../../src/sentry/ignore-errors.ts'
import { startSdk } from './helpers/sdk.ts'

/* The decision is made by the same SDK filter as in the browser. */
async function isIgnored(title: string, { network = false, own = [] as (string | RegExp)[] } = {}): Promise<boolean> {
  const sdk = startSdk({
    integrations: [eventFiltersIntegration({ disableErrorDefaults: true })],
    ignoreErrors: buildIgnoreErrors(network, own),
  })
  const separator = title.indexOf(': ')
  captureEvent({ exception: { values: [{ type: title.slice(0, separator), value: title.slice(separator + 2) }] } })
  const events = await sdk.take()
  return events.length === 0
}

describe('шум фреймворка молчит у всех', () => {
  test.each([
    'AbortError: Transition was skipped',
    'InvalidStateError: Skipped ViewTransition due to document being hidden',
    'FetchError: [GET] "https://app.example.com/_nuxt/builds/meta/4a5f1730.json": <no response> Load failed',
    'FetchError: [GET] "/_nuxt/builds/latest.json": 404 Not Found',
    'console.error: [NUXT_E5002]',
    'console.error: [NUXT_E1005]',
    'console.error: Hydration completed but contains mismatches.',
    'console.warn: [Icon] failed to load icon `circle-flags:by`',
    'SecurityError: The operation is insecure.',
    "SecurityError: Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
    'AbortError: signal is aborted without reason',
    'TypeError: Failed to fetch dynamically imported module: https://cdn.example.com/_nuxt/x.js',
    'TypeError: Importing a module script failed.',
  ])('%s', async (title) => {
    expect(await isIgnored(title)).toBe(true)
  })
})

/* The helper above runs the SDK's own filter too, and an event that leaves without the SDK meets only our list. */
test.each([
  'Non-Error promise rejection captured with value: Object Not Found Matching Id:3, MethodName:simulateEvent, ParamCount:1',
  'Error invoking postMessage: Java object is gone',
  'Java exception was raised during method invocation',
  "Can't find variable: _AutofillCallbackHandler",
  'can\'t redefine non-configurable property "solana"',
])('the noise of injected scripts is known without the SDK: %s', (text) => {
  const patterns = buildIgnoreErrors(false, [])
  expect(patterns.some((pattern) => pattern instanceof RegExp && pattern.test(text))).toBe(true)
})

describe('настоящие ошибки — события, даже когда похожи на шум', () => {
  test.each([
    "TypeError: Cannot read properties of undefined (reading 'id')",
    'FetchError: [GET] "/api/orders": 500 Internal Server Error',
    'FetchError: [GET] "/api/orders": <no response> signal timed out',
    'console.error: [NUXT_E5001]',
    'console.error: [NUXT_E1003]',
    'AbortError: signal is aborted: таймаут',
  ])('%s', async (title) => {
    expect(await isIgnored(title, { network: true })).toBe(false)
  })
})

describe('сетевые сбои молчат только по просьбе проекта', () => {
  test.each([
    'TypeError: Failed to fetch',
    'TypeError: Failed to fetch (app.example.com)',
    'TypeError: Load failed',
    'TypeError: Load failed (localhost:3000)',
    'TypeError: NetworkError when attempting to fetch resource. (app.example.com)',
    'FetchError: [GET] "/api/orders?page=2": <no response> Failed to fetch',
    'FetchError: [PATCH] "/api/orders/1": <no response> Load failed',
    'FetchError: [GET] "/api/orders": <no response> NetworkError when attempting to fetch resource.',
    'Error: Page not found: /old',
  ])('%s', async (title) => {
    expect([await isIgnored(title), await isIgnored(title, { network: true })]).toEqual([false, true])
  })
})

test.each([
  ['Error: Свой шум', true],
  ['Error: превышена квота', true],
  ['Error: другое', false],
])('шаблоны проекта — поверх встроенных, регулярка и подстрока: %s', async (title, ignored) => {
  expect(await isIgnored(title, { own: [/^свой шум$/iu, 'квота'] })).toBe(ignored)
})
