import { describe, expect, test } from 'bun:test'

import { parse } from 'acorn'

import { buildEarlySessionScript } from '../../src/access/early-session.ts'
import { buildDeadLoadScript } from '../../src/deploy-guard/inline/dead-load.ts'
import { buildImportmapCheckScript } from '../../src/deploy-guard/inline/importmap-check.ts'
import { buildLateStylesScript } from '../../src/deploy-guard/inline/late-styles.ts'
import { buildLoadWatchdogScript } from '../../src/deploy-guard/inline/load-watchdog.ts'
import { screenWords } from '../../src/deploy-guard/inline/words.ts'
import { minifyInline } from '../../src/inline-scripts/minify.ts'
import { buildEarlyBeaconScript } from '../../src/sentry/build/early-beacon.ts'

/* The behavior of the scripts is in app.test.ts. Here is what a fresh browser would not notice. */

const theme = {
  light: { bg: '</script><script>alert(1)</script>', fg: '<!-- <script>' },
  dark: { bg: '`${1}` </script>', fg: 'строка\n"в кавычках"' },
  font: '</script>"Example\\Sans',
}

const beacon = {
  dsn: 'https://key@o1.ingest.sentry.io/1',
  tunnelEndpoint: '/api/sentry-tunnel',
  release: '</script><!--\u2028\u2029"\'\\$&`',
  disabledRoutes: ['^/a/[^/]+$'],
  version: '1.0.0',
}

/* The script's strings, numbers and regexps in order; field names do not count: the minifier strips their quotes. */
function literalsOf(script: string): unknown[] {
  const found: unknown[] = []
  const visit = (node: object): void => {
    if ('type' in node && node.type === 'Literal' && 'value' in node) found.push(node.value)
    for (const [name, child] of Object.entries(node)) {
      if (name !== 'key' && typeof child === 'object' && child !== null) visit(child)
    }
  }
  visit(parse(script, { ecmaVersion: 5 }))
  return found
}

describe.each([
  [
    '«Страница не загрузилась»',
    buildDeadLoadScript({ theme, buildAssetsDir: '/_nuxt/', words: screenWords('deadLoad', undefined) }),
  ],
  ['сторож загрузки', buildLoadWatchdogScript(45_000)],
  ['late styles', buildLateStylesScript()],
  ['«Браузер устарел»', buildImportmapCheckScript(theme, screenWords('oldBrowser', undefined))],
  ['ранний отчёт Sentry', buildEarlyBeaconScript(beacon)],
  ['запрос «кто вошёл»', buildEarlySessionScript({ baseURL: '/"</script><!--/', skip: '^/"</script><!--/$' })],
])('%s', (_name, script) => {
  describe.each([
    ['как написан', () => script],
    ['как едет в страницу', () => minifyInline(script)],
  ])('%s', (_form, read) => {
    test('разбирается браузером, который знает только ES5', async () => {
      const code = await read()
      expect(() => parse(code, { ecmaVersion: 5 })).not.toThrow()
    })

    test('не закрывает собственный тег <script>', async () => {
      expect(await read()).not.toMatch(/<\/script|<!--/i)
    })
  })

  test('минификация делает его короче на пятую часть и не меняет ни одного значения', async () => {
    const code = await minifyInline(script)
    expect(code.length).toBeLessThan(script.length * 0.8)
    expect(literalsOf(code)).toEqual(literalsOf(script))
  })
})

test('скрипт с ошибкой роняет сборку, а не пропадает из страницы молча', async () => {
  await expect(minifyInline('function (')).rejects.toThrow('встроенный скрипт не минифицирован')
})
