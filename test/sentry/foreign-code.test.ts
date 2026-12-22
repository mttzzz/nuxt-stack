import { describe, expect, test } from 'bun:test'

import { isForeignCode } from '../../src/sentry/runtime/utils/foreign-code.ts'

const PAGE = 'https://app.example.com/orders'
const BUNDLE = 'https://cdn.example.com/_nuxt/BjX1a.js'
const DOCUMENT = new Set([PAGE])

function isForeign(files: (string | undefined)[], { type = 'Error', value = 'сбой' } = {}): boolean {
  const frames = files.map((filename) => ({ filename }))
  return isForeignCode({ exception: { values: [{ type, value, stacktrace: { frames } }] } }, DOCUMENT)
}

describe('ни одного нашего кадра — чужой код', () => {
  test.each([
    ['расширение Chrome', ['chrome-extension://abc/content.js']],
    ['расширение Firefox', ['moz-extension://abc/content.js']],
    ['расширение Safari', ['safari-web-extension://abc/content.js']],
    ['патч глобала расширением', ['<anonymous>', '<anonymous>']],
    ['кадры без файла', [undefined, '']],
    ['скрипт без адреса в Chrome на iOS', ['undefined']],
    ['от стека остались кадры движка', ['[native code]', '[native code]']],
    ['скрипт, приписанный документу', [PAGE, `${PAGE}?tab=1`, `${PAGE}#top`]],
  ])('%s', (_name, files) => {
    expect(isForeign(files)).toBe(true)
  })

  test('стека нет, но текст точно известен', () => {
    expect(isForeign([], { value: 'La' })).toBe(true)
  })
})

describe('наше', () => {
  test.each([
    ['кадр бандла среди чужих', ['chrome-extension://abc/content.js', BUNDLE, '[native code]']],
    ['документ, которого вкладка не открывала', ['https://app.example.com/other']],
  ])('%s', (_name, files) => {
    expect(isForeign(files)).toBe(false)
  })

  test('стека нет и текст незнакомый', () => {
    expect(isForeign([], { value: 'Lazy chunk failed' })).toBe(false)
    expect(isForeignCode({ message: 'строка' }, DOCUMENT)).toBe(false)
  })
})
