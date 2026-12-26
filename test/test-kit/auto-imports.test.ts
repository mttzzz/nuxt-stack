import { describe, expect, test } from 'bun:test'

import * as compiler from 'vue/compiler-sfc'

import { injectAutoImports } from '../../src/test/component/auto-imports.ts'

/* Which names a file gets from Nuxt. A name too many breaks it (declared twice), a name too few fails when it is called. */
const IMPORTS = new Map(
  [
    { as: 'ref', name: 'ref', from: 'vue' },
    { as: 'watch', name: 'watch', from: 'vue' },
    { as: 'readonly', name: 'readonly', from: 'vue' },
    { as: 'format', name: 'default', from: '/app/utils/format' },
    { as: 'rules', name: '*', from: '/app/utils/rules' },
    { as: '$fetch', name: '$fetch', from: 'virtual:runtime' },
  ].map((item) => [item.as, item]),
)
const inject = (code: string): string => injectAutoImports(compiler, code, IMPORTS)
const namesIn = (code: string): string[] =>
  Array.from(
    inject(code)
      .slice(code.length)
      .matchAll(/^import .*?(?<name>[$\w]+)(?: \})? from /gmu),
    ({ groups }) => String(groups?.name),
  ).toSorted()

describe('taken from Nuxt', () => {
  test.each<[code: string, names: string[]]>([
    ['const a = ref(1)', ['ref']],
    ['const load = async (): Promise<unknown> => await $fetch(`/api/${rules.path}`)', ['$fetch', 'rules']],
    ['const table = { ref, format: format(1) }', ['format', 'ref']],
    ['export { watch }', ['watch']],
    ['export default watch', ['watch']],
    ['const pick = ({ value = ref(1) }) => value', ['ref']],
    ['class Store { state = ref(0) }', ['ref']],
    ['const a = <T,>(value: T) => ref(value) as unknown', ['ref']],
    ['const n = (() => { const watch = 1; return watch })(); watch(n)', ['watch']],
    ['function first(ref: number) { return ref }\nconst b = ref(first(1))', ['ref']],
  ])('%s', (code, names) => {
    expect(namesIn(code)).toEqual(names)
  })
})

describe('the file has its own, or it is not a value', () => {
  test.each([
    "import { ref } from './own'\nref(1)",
    "import ref, { type X as watch } from './own'\nref(watch)",
    "import * as rules from './own'\nrules.a()",
    'const { value: ref, ...watch } = own\nref(watch)',
    'const [ref, [watch]] = own\nref(watch)',
    'export const ref = 1, watch = ref',
    'export function format(a: string): string\nexport function format(a: number): string\nexport function format(a: unknown) { return String(a) }\nformat(1)',
    'export default function watch() { return watch }',
    'export class ref {}\nnew ref()',
    'enum rules { a = 1 }\nrules.a',
    'const f = (ref: number, { watch }: Own, ...rules: string[]) => ref + watch + rules',
    'for (const ref of own) ref.a()',
    'try { own() } catch (watch) { log(watch) }',
    'const o = { ref: 1, watch() {}, rules }.ref; const rules = 2',
    'own.ref.watch(own?.format)',
    'interface A { readonly ref: string; watch: readonly string[] }',
    'type B = typeof ref',
    "const text = 'ref(1)' /* watch(1) */ + `format`",
    'ref: for (;;) break ref',
  ])('%s', (code) => {
    expect(inject(code)).toBe(code)
  })
})

test('the lines of the file keep their numbers, and every kind of export is imported its own way', () => {
  const code = "import { h } from 'vue'\n\nformat(rules, h(ref))"
  expect(inject(code)).toBe(`${code}
import format from "/app/utils/format"
import * as rules from "/app/utils/rules"
import { ref as ref } from "vue"
`)
})

test('a name of a template: the context first, then Nuxt, unwrapped', async () => {
  const code = 'const show = (_ctx: object) => [_ctx.ref, _ctx.own, _ctx.ref]'
  const injected = inject(code)
  expect(injected).toStartWith(
    'const show = (_ctx: object) => [("ref" in _ctx ? _ctx.ref : __auto_unref_(__auto_ref)), _ctx.own, ("ref" in _ctx ? _ctx.ref : __auto_unref_(__auto_ref))]\n',
  )
  expect(injected.match(/^import /gmu)).toHaveLength(2)
})

test.each(['', '/* ref(1) */', "'use strict'"])('a file without a statement: %s', (code) =>
  expect(inject(code)).toBe(code),
)
