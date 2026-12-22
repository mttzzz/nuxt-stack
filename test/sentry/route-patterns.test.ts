import { describe, expect, test } from 'bun:test'

import { routePatternSource } from '../../src/sentry/build/route-patterns.ts'

const matches = (pattern: string, path: string) => new RegExp(routePatternSource(pattern)).test(path)

describe('шаблон и пути', () => {
  test.each<[string, string[], string[]]>([
    ['/a', ['/a'], ['/a/', '/a/b', '/ab', '/A', '/']],
    ['/a/**', ['/a', '/a/', '/a/b', '/a/b/c.d', '/a/%D0%BA', '/a/b\nc'], ['/ab', '/x/a', '/A/b', '/']],
    ['/**', ['/', '/a', '/a/b/'], []],
    ['/a/*', ['/a/b', '/a/b.c'], ['/a', '/a/', '/a/b/c']],
    ['/a/*/edit', ['/a/1/edit'], ['/a/edit', '/a//edit', '/a/1/2/edit', '/a/1/edit/x']],
    ['/*/**', ['/a', '/a/b/c'], ['/']],
    ['/v1.0/**', ['/v1.0/x'], ['/v1x0/x']],
    [String.raw`/a+(b)[c]{2}|$\d`, [String.raw`/a+(b)[c]{2}|$\d`], ['/aabcc', '/a']],
  ])('%s', (pattern, inside, outside) => {
    expect(inside.filter((path) => !matches(pattern, path))).toEqual([])
    expect(outside.filter((path) => matches(pattern, path))).toEqual([])
  })
})

test.each(['/a*', '/a/b*c', '/a/**/b', '/**/', '/a/***', '**'])(
  '%s — ошибка сборки, а не молчаливое «не совпало»',
  (pattern) => {
    expect(() => routePatternSource(pattern)).toThrow(`шаблон ${JSON.stringify(pattern)} не поддержан`)
  },
)
