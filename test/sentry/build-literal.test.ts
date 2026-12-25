import { expect, test } from 'bun:test'
import { runInNewContext } from 'node:vm'

import { serializeBuildLiteral } from '../../src/sentry/build/build-literal.ts'

/* The literal goes into a build module: what matters is how the engine reads it. */
const read = (literal: string): unknown => runInNewContext(`(${literal})`)

test.each<[string, unknown]>([
  ['строка с кавычками, переносами и обратной косой', 'a"b\'c\\d\n\u2028`${e}`'],
  ['число и флаг', [42, false]],
  ['ничего', undefined],
  ['регулярка с флагами', /^\[(?<code>E\d+)\]$/iu],
  ['регулярка со слешами', /\/_nuxt\/builds\/.*"/],
  ['регулярка из строки', new RegExp('^/check(?:/.*)?$')],
  ['вложенные списки', [/^a$/, 'b', [/c/g]]],
])('%s', (_name, value) => {
  expect(Bun.inspect(read(serializeBuildLiteral(value)))).toBe(Bun.inspect(value))
})
