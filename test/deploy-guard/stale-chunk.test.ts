import { expect, test } from 'bun:test'

import { failedChunkUrl, isStaleChunkError } from '../../src/deploy-guard/stale-chunk.ts'

const URL = 'https://app.example.com/_nuxt/about.js'

/* The texts are as the browsers themselves write them: a normal run uses Chromium only. */
test.each([
  ['Chromium', `Failed to fetch dynamically imported module: ${URL}`, URL],
  ['Firefox', `error loading dynamically imported module: ${URL}`, URL],
  ['Safari', 'Importing a module script failed.', undefined],
  ['Safari, вместо файла HTML', `'text/html' is not a valid JavaScript MIME type for module script '${URL}'.`, URL],
  [
    'Vite, стиль чанка',
    'Unable to preload CSS for https://app.example.com/_nuxt/about.css',
    'https://app.example.com/_nuxt/about.css',
  ],
])('%s: сбой загрузки узнан, адрес файла найден', (_browser, message, url) => {
  const error = new TypeError(message)

  expect(isStaleChunkError(error)).toBe(true)
  expect(failedChunkUrl(error)).toBe(url)
})

test.each([
  new TypeError("Cannot read properties of undefined (reading 'bytes')"),
  new TypeError('Failed to fetch'),
  undefined,
])('%p — не сбой загрузки чанка', (error) => {
  expect(isStaleChunkError(error)).toBe(false)
})
