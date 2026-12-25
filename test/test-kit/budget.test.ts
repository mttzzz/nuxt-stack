import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'

import { criticalPathBudget } from '../../src/test/e2e/budget.ts'
import { buildFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { installProject, run } from './project.ts'

setDefaultTimeout(60_000)

const roomy = { js: 1_000_000, css: 100_000 }

describe('настоящая сборка Nuxt', () => {
  let dir: string
  let host: string
  let stop: () => Promise<unknown>

  beforeAll(async () => {
    dir = await installProject('budget', [])
    await buildFixture(dir, {})
    const server = spawnServer(dir, {})
    stop = () => {
      server.kill()
      return server.exited
    }
    host = await listeningUrl(server)
  }, 180_000)

  afterAll(async () => {
    await stop()
    await removeFixture(dir)
  })

  test('меряет байты brotli того, что ждёт страница, а entry — один раз', async () => {
    const html = await (await fetch(host)).text()
    const entry = /"#entry":"(?<src>[^"]+)"/u.exec(html)?.groups?.src ?? ''
    /* Nuxt names the entry twice: without this the "exactly once" check would enforce nothing. */
    expect(html).toContain(`<link rel="modulepreload" as="script" crossorigin href="${entry}">`)

    const measured = await criticalPathBudget({ host, budgets: roomy })

    const scripts = measured.js.map(({ url }) => url)
    expect(scripts).toContain(entry)
    expect(new Set(scripts).size).toBe(scripts.length)
    for (const { url, bytes, encoding } of [...measured.js, ...measured.css]) {
      const file = join(dir, '.output/public', url)
      expect([url, encoding, bytes]).toEqual([url, 'br', statSync(`${file}.br`).size])
    }
    expect(measured.css.length).toBeGreaterThan(0)
  })

  test('тяжелее потолка — ошибка с разбивкой по файлам', async () => {
    const failure = criticalPathBudget({ host, budgets: { js: 1000, css: 100_000 } })
    await expect(failure).rejects.toThrow(/JS критического пути \/: \d+ байт, бюджет 1000\n +\d+ br \/_nuxt\/\S+\.js/u)
    await expect(criticalPathBudget({ host, budgets: { js: 1_000_000, css: 100 } })).rejects.toThrow(
      /^CSS критического пути/u,
    )
  })
})

/* The project type-checks the package sources. It may not have installed Playwright: then all types from
   there become `any`, and a callback without annotated parameters fails the check on the project's side. */
test('типы подпутя чисты и без Playwright', async () => {
  const dir = await installProject('budget', ['@types', 'typescript'])
  try {
    const store = join(dir, 'node_modules/.bun/nuxt-stack/node_modules')
    await Promise.all(['@playwright', 'playwright-core'].map((name) => rm(join(store, name))))
    await Bun.write(join(dir, 'check.ts'), "export { criticalPathBudget } from '@mttzzz/nuxt-stack/test/e2e'\n")
    const compilerOptions = {
      strict: true,
      noUncheckedIndexedAccess: true,
      noEmit: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      module: 'preserve',
      target: 'ESNext',
      lib: ['ESNext', 'DOM', 'DOM.Iterable'],
      types: ['bun'],
    }
    await Bun.write(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['check.ts'] }))
    const { code, output } = await run(dir, ['bun', 'check', '--no-script', '-p', 'tsconfig.json'])
    expect({ code, output }).toEqual({ code: 0, output: expect.stringContaining('No type errors') })
  } finally {
    await removeFixture(dir)
  }
})

const page = (head: string): string => `<!doctype html><head>${head}</head><body></body>`

describe('что ждёт страница и как это отдано', () => {
  const source = `export const words = '${'слово '.repeat(400)}'`
  const compressed = brotliCompressSync(source)
  const importMap = '<script type="importmap">{"imports":{"#entry":"/entry.js"}}</script>'
  const style = '<link rel="stylesheet" href="/app.css" crossorigin>'

  let server: Bun.Server<undefined>
  let shells: Record<string, string>

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const { pathname } = new URL(request.url)
        const shell = shells[pathname]
        if (shell !== undefined) return new Response(shell, { headers: { 'content-type': 'text/html' } })
        if (pathname === '/plain.js') return new Response(source)
        if (pathname === '/gone.js') return new Response('нет', { status: 404 })
        return new Response(compressed, { headers: { 'content-encoding': 'br' } })
      },
    })
    shells = {
      '/': page(
        `${style}${importMap}<link rel="modulepreload" href="/entry.js"><link rel="modulepreload" href="/chunk.js">` +
          '<script src="/legacy.js"></script><script type="module" src="/entry.js"></script>' +
          '<script async src="/metrics.js"></script><script nomodule src="/old.js"></script>' +
          '<link rel="prefetch" href="/later.js">',
      ),
      '/plain': page(`${style}<script type="importmap">{"imports":{"#entry":"/plain.js"}}</script>`),
      '/bare': page(importMap),
      '/foreign': page(`${style}${importMap}<link rel="stylesheet" href="https://fonts.example.com/a.css">`),
      '/cdn': page(`${style}<script type="importmap">{"imports":{"#entry":"https://cdn.example.com/e.js"}}</script>`),
      '/gone': page(`${style}${importMap}<script src="/gone.js"></script>`),
      '/static': page(style),
    }
  })

  afterAll(() => server.stop(true))

  const budget = (path: string, allow: string[] = []) =>
    criticalPathBudget({ host: `http://127.0.0.1:${String(server.port)}`, path, budgets: roomy, allow })

  test('считает байты как пришли по сети: синхронные скрипты — да, async, nomodule и prefetch — нет', async () => {
    const { js, css } = await budget('/')
    expect(js.map(({ url }) => url).toSorted()).toEqual(['/chunk.js', '/entry.js', '/legacy.js'])
    expect(js.map(({ bytes }) => bytes)).toEqual([compressed.length, compressed.length, compressed.length])
    expect(css).toEqual([{ url: '/app.css', bytes: compressed.length, encoding: 'br' }])
  })

  test.each([
    ['/plain', 'entry отдан как identity, а не br'],
    ['/bare', 'нет ни одного стиля'],
    ['/foreign', 'ждёт чужой сервер: https://fonts.example.com/a.css'],
    ['/gone', '/gone.js: статус 404'],
    ['/static', 'нет import map с #entry'],
  ])('%s — не проходит молча', async (path, reason) => {
    await expect(budget(path)).rejects.toThrow(reason)
  })

  test('allow пускает чужой ресурс мимо суммы, но не чужой entry', async () => {
    const { css } = await budget('/foreign', ['https://fonts.example.com'])
    expect(css.map(({ url }) => url)).toEqual(['/app.css'])
    await expect(budget('/cdn', ['https://cdn.example.com'])).rejects.toThrow('entry с чужого адреса')
  })

  test('адрес не той страницы — ошибка, а не пустой замер', async () => {
    shells['/moved'] = ''
    await expect(budget('/moved')).rejects.toThrow('нет import map с #entry')
  })
})
