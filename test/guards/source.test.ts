import { describe, expect, it } from 'bun:test'

import { findCalls, importsOf, readSource, readVueSource, specifiersOf } from '../../src/test/guards/source.ts'

const squeeze = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim()

describe('разбор исходника', () => {
  it.each([
    ['комментарии', 'a() // b()\n/* c() */ d()', 'a() d()'],
    ['адрес в строке — не комментарий', "x('https://example.com') // y", "x('https://example.com')"],
    ['кавычка в регулярке не открывает строку', String.raw`x(/["'\/]/u) // y`, String.raw`x(/["'\/]/u)`],
    ['деление — не регулярка', "a / b / c // 'd", 'a / b / c'],
    ['комментарий внутри вставки шаблона', 'x(`a ${/* b */ c} // d`)', 'x(`a ${ c} // d`)'],
  ])('без комментариев: %s', (_, text, expected) => {
    expect(squeeze(readSource(text).code)).toBe(expected)
  })

  it.each([
    ['строка с кодом внутри', "a('b(c)')", "a(' ')"],
    ['экранированная кавычка', String.raw`a('b\'c', d)`, "a(' ', d)"],
    ['вложенные шаблоны и скобки объекта', 'a(`b ${c({ d: `e` })} f`)', 'a(` ${c({ d: ` ` })} `)'],
    ['регулярка со скобкой', 'a(/[(]/u, b)', 'a(/ /u, b)'],
  ])('без содержимого строк: %s', (_, text, expected) => {
    expect(squeeze(readSource(text).bare)).toBe(expected)
  })

  it('смещения не съезжают на символах из двух кодовых единиц и переводах строк', () => {
    const text = "/* 😀\n */ a('😀\\n', `\n😀`)\nb()"
    const { code, bare } = readSource(text)
    expect([code.indexOf('b()'), bare.indexOf('b()')]).toEqual([text.indexOf('b()'), text.indexOf('b()')])
    expect(bare.split('\n')).toHaveLength(text.split('\n').length)
  })

  it('из .vue берёт только скрипты, а строки считает по файлу', () => {
    const text = `<template>\n  <p @click="a('don\\'t')">a(1)</p>\n</template>\n<script setup lang="ts">\na(2)\n</script>\n`
    expect(findCalls(readVueSource(text), /\ba\(/gu)).toMatchObject([{ line: 5, args: ['2'] }])
  })

  it('скобка в атрибуте generic тег не закрывает', () => {
    const generic = 'generic="T extends z.ZodObject<any>, R extends Row"'
    const text = `<script lang="ts">\nimport a from 'a'\n</script>\n<script setup lang="ts" ${generic}>\nimport b from 'b'\n</script>\n`
    const source = readVueSource(text)
    expect(specifiersOf(source)).toEqual(['a', 'b'])
    expect(source.code.indexOf('import b')).toBe(text.indexOf('import b'))
    expect(source.code).not.toContain('Row')
  })
})

describe('вызовы и импорты', () => {
  it('аргументы делятся по запятым верхнего уровня', () => {
    const [call] = findCalls(readSource("f(a, { b: [1, 2] }, g(',', ')'))"), /\bf\(/gu)
    expect(call?.args).toEqual(['a', '{ b: [1, 2] }', "g(',', ')')"])
  })

  it('спецификаторы — у всех форм импорта и ни у чего другого', () => {
    const text = [
      "import { a } from '~~/one'",
      "import type { B } from '~~/two'",
      "import {\n  c,\n} from '~~/three'",
      "import '~~/four'",
      "export * from '~~/five'",
      "const d = await import('~~/six')",
      "type E = typeof import('~~/seven')",
      "mock.module('~~/eight', () => ({}))",
      "const f = Array.from('abc')",
      "const g = { from: 'a' }",
      "// import '~~/nine'",
    ].join('\n')
    expect(specifiersOf(readSource(text))).toEqual(
      ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].map((name) => `~~/${name}`),
    )
  })

  it('типовой импорт отличается от обычного', () => {
    const text = [
      "import type { A } from 'a'",
      "import { type B } from 'b'",
      "import { type C, d as e } from 'c'",
      "import f from 'f'",
    ].join('\n')
    expect(importsOf(readSource(text))).toEqual([
      { specifier: 'a', typeOnly: true, names: ['A'] },
      { specifier: 'b', typeOnly: true, names: ['B'] },
      { specifier: 'c', typeOnly: false, names: ['C', 'd'] },
      { specifier: 'f', typeOnly: false, names: [] },
    ])
  })
})
