import { describe, expect, test } from 'bun:test'

import { buildIgnoreErrors } from '../../src/sentry/ignore-errors.ts'
import { browserEvent } from '../../src/sentry/runtime/utils/browser-event.ts'

/* The decision is made by the same code as in the browser. */
function isIgnored(title: string, { network = false, own = [] as (string | RegExp)[] } = {}): boolean {
  const separator = title.indexOf(': ')
  const [name, text] = [title.slice(0, separator), title.slice(separator + 2)]
  const rules = { ignoreErrors: buildIgnoreErrors(network, own), documentUrls: new Set<string>(), clean: String }
  const site = new Error(text)
  const problem = name.startsWith('console.')
    ? { line: { message: text, args: [], site } }
    : { thrown: Object.assign(site, { name }) }
  return browserEvent({ level: name === 'console.warn' ? 'warning' : 'error', ...problem }, rules) === undefined
}

describe('шум фреймворка молчит у всех', () => {
  test.each([
    'AbortError: Transition was skipped',
    'InvalidStateError: Skipped ViewTransition due to document being hidden',
    'FetchError: [GET] "https://app.example.com/_nuxt/builds/meta/4a5f1730.json": <no response> Load failed',
    'FetchError: [GET] "/_nuxt/builds/latest.json": 404 Not Found',
    'console.error: [NUXT_E5002]',
    'console.error: [NUXT_E1005]',
    'console.error: [NUXT_E1012]',
    'console.error: Hydration completed but contains mismatches.',
    'console.warn: [Icon] failed to load icon `circle-flags:by`',
    'SecurityError: The operation is insecure.',
    "SecurityError: Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
    'AbortError: signal is aborted without reason',
    'TypeError: Failed to fetch dynamically imported module: https://cdn.example.com/_nuxt/x.js',
    'TypeError: Importing a module script failed.',
    'Error: Script error.',
    'Error: ResizeObserver loop completed with undelivered notifications.',
    'UnhandledRejection: Non-Error promise rejection captured with value: Object Not Found Matching Id:3, MethodName:simulateEvent, ParamCount:1',
    'Error: Error invoking postMessage: Java object is gone',
    'Error: Java exception was raised during method invocation',
    "ReferenceError: Can't find variable: _AutofillCallbackHandler",
    'TypeError: can\'t redefine non-configurable property "solana"',
  ])('%s', (title) => {
    expect(isIgnored(title)).toBe(true)
  })
})

describe('настоящие ошибки — события, даже когда похожи на шум', () => {
  test.each([
    "TypeError: Cannot read properties of undefined (reading 'id')",
    'FetchError: [GET] "/api/orders": 500 Internal Server Error',
    'FetchError: [GET] "/api/orders": <no response> signal timed out',
    'console.error: [NUXT_E5001]',
    'console.error: [NUXT_E1003]',
    'AbortError: signal is aborted: таймаут',
  ])('%s', (title) => {
    expect(isIgnored(title, { network: true })).toBe(false)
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
  ])('%s', (title) => {
    expect([isIgnored(title), isIgnored(title, { network: true })]).toEqual([false, true])
  })
})

test.each([
  ['Error: Свой шум', true],
  ['Error: превышена квота', true],
  ['Error: другое', false],
])('шаблоны проекта — поверх встроенных, регулярка и подстрока: %s', (title, ignored) => {
  expect(isIgnored(title, { own: [/^свой шум$/iu, 'квота'] })).toBe(ignored)
})
