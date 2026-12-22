import { describe, expect, test } from 'bun:test'

import { parse } from 'acorn'

import { buildDeadLoadScript } from '../../src/deploy-guard/inline/dead-load.ts'
import { buildImportmapCheckScript } from '../../src/deploy-guard/inline/importmap-check.ts'
import { buildLoadWatchdogScript } from '../../src/deploy-guard/inline/load-watchdog.ts'

/* Поведение скриптов — app.test.ts. Здесь то, чего свежий браузер не заметит. */

const theme = { light: { bg: '</script><script>alert(1)</script>' }, font: '</script>"Example\\Sans' }

describe.each([
  ['«Страница не загрузилась»', buildDeadLoadScript({ theme, buildAssetsDir: '/_nuxt/' })],
  ['сторож загрузки', buildLoadWatchdogScript(45_000)],
  ['«Браузер устарел»', buildImportmapCheckScript(theme)],
])('%s', (_name, script) => {
  test('разбирается браузером, который знает только ES5', () => {
    expect(() => parse(script, { ecmaVersion: 5 })).not.toThrow()
  })

  test('не закрывает собственный тег <script>', () => {
    expect(script).not.toMatch(/<\/script|<!--/i)
  })
})
