import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, type BrowserContext, type CDPSession, chromium } from 'playwright-core'

import { type FirstScreen, measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import { buildFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { randomText } from './fixtures/first-screen/random-text.ts'
import { installProject, type Outcome, type PlaywrightRun, readReport, run, runPlaywright } from './project.ts'

/* Настоящая сборка Nuxt, её сервер и тест проекта под настоящим Playwright. Поломки те, ради которых проверка и нужна: стенд на каждую. */

setDefaultTimeout(60_000)

const pathOf = (url: string) => new URL(url).pathname
/** Ожидания по порядку: `1 /orders`. */
const chainOf = ({ files }: FirstScreen) => files.map(({ step, url }) => `${String(step)} ${pathOf(url)}`)

/* Страницы из одного скрипта: каждая просит по сети своим порядком. */
const show = "document.body.append(document.createElement('input'))"
const site: Record<string, string> = {
  '/landed': `await fetch('/api/data'); ${show}`,
  '/leaving': `
    await fetch('/api/session')
    fetch('/api/unsent')
    location.replace('/landed')
    setTimeout(() => fetch('/api/abandoned'), 5)`,
  '/apart': `
    await fetch('/api/session')
    setTimeout(() => fetch('/api/soon').then(() => ${show}), 90)
    await fetch('/api/data')`,
  '/cancelled': `
    const stop = new AbortController()
    fetch('/api/cancelled', { signal: stop.signal }).catch(() => {})
    stop.abort()
    await fetch('/api/data')
    ${show}`,
  '/mocked': `await fetch('/api/mocked'); await fetch('/api/data'); ${show}`,
  '/more': `await fetch('/api/data'); ${show}; fetch('/api/more').then(() => fetch('/api/later'))`,
  '/menu': `await fetch('/api/data'); await import('/menu.js'); ${show}`,
  '/observed': `
    fetch('/api/data')
    new IntersectionObserver((_, observer) => {
      observer.disconnect()
      fetch('/api/visible').then(() => ${show})
    }).observe(document.body.appendChild(document.createElement('p')))`,
  '/endless': "fetch('/api/endless')",
}

const siteServer = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/moved') return Response.redirect(new URL('/landed', request.url).href, 302)
    if (pathname === '/api/endless') return new Response(new ReadableStream({ start: (sink) => sink.enqueue('…') }))
    if (pathname === '/menu.js') {
      return new Response('export default 1', { headers: { 'content-type': 'text/javascript' } })
    }
    /* Сессия приходит посреди ожидания тишины, а страница, с которой уходят, успевает попросить ещё. */
    await Bun.sleep(pathname === '/api/session' ? 60 : 30)
    const script = site[pathname]
    if (script === undefined) return Response.json({})
    const html = `<!doctype html><link rel="prefetch" href="/menu.js"><body><script type="module">${script}</script>`
    return new Response(html, { headers: { 'content-type': 'text/html' } })
  },
})
const pages = `http://127.0.0.1:${String(siteServer.port)}`

let browser: Browser
let endless: Promise<unknown>

beforeAll(async () => {
  browser = await chromium.launch()
  endless = measure(`${pages}/endless`, 'input').catch((error: unknown) => error)
})

afterAll(() => Promise.all([browser.close(), siteServer.stop(true)]))

/** Замер в своём окне: `prepare` — до него. */
async function measure(
  address: string,
  ready: string,
  prepare?: (context: BrowserContext) => Promise<unknown>,
): Promise<FirstScreen> {
  const context = await browser.newContext()
  try {
    await prepare?.(context)
    return await measureFirstScreen(await context.newPage(), address, ready)
  } finally {
    await context.close()
  }
}

describe('первый экран собранного проекта', () => {
  const SIGN_IN = '/auth/signin'
  const ORDERS = '/orders/[client]'
  const cleanups: (() => unknown)[] = []

  let dir: string
  let host: string
  let uncompressed: string
  let missing: PlaywrightRun
  let isWrittenSilently: boolean
  let accepting: Omit<PlaywrightRun, 'code'>
  let broken: PlaywrightRun
  let shifted: PlaywrightRun
  let signedOut: Promise<unknown>

  async function serve(from: string, env: Record<string, string> = {}): Promise<string> {
    const server = spawnServer(from, env)
    cleanups.push(() => {
      server.kill()
      return server.exited
    })
    return listeningUrl(server)
  }

  beforeAll(async () => {
    const [own, shared] = await Promise.all([
      installProject('first-screen', ['@playwright/test']),
      installProject('first-screen', []),
    ])
    dir = own
    cleanups.push(
      () => removeFixture(own),
      () => removeFixture(shared),
    )
    /* Как ставит `bun install`: команду из сообщения запускаем как есть. */
    await mkdir(join(dir, 'node_modules/.bin'), { recursive: true })
    await symlink('../@playwright/test/cli.js', join(dir, 'node_modules/.bin/playwright'))
    await Promise.all([buildFixture(own, {}), buildFixture(shared, { FIXTURE_SHARED_CHART: '1' })])

    host = await serve(dir)
    /* Шлюз, который до сервера просьбу о сжатии не доносит. */
    const gateway = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const { pathname, search } = new URL(request.url)
        const cookie = request.headers.get('cookie') ?? ''
        return fetch(host + pathname + search, {
          headers: { cookie, 'accept-encoding': 'identity' },
          redirect: 'manual',
        })
      },
    })
    cleanups.push(() => gateway.stop(true))
    uncompressed = `http://127.0.0.1:${String(gateway.port)}`

    signedOut = measure(`${host}/orders/first`, 'tbody tr').catch((error: unknown) => error)

    const measured = (stands: Record<string, string>, files = ['first-screen']) =>
      runPlaywright(dir, files, { STANDS: JSON.stringify(stands) })
    const accepted = Bun.file(join(dir, 'first-screen.json'))
    missing = await measured({ исправный: host })
    isWrittenSilently = await accepted.exists()
    const command = /примите: (?<command>.+)$/mu.exec(missing.tests[0]?.errors ?? '')?.groups?.command ?? 'false'
    const { output } = await run(dir, ['sh', '-c', command], { STANDS: JSON.stringify({ исправный: host }) })
    accepting = await readReport(dir, output)

    broken = await measured(
      {
        исправный: host,
        'без перехвата': host,
        'графики в общем чанке': await serve(shared),
        'лишние значки': await serve(dir, { NUXT_PUBLIC_MORE_ICONS: 'true' }),
        'лишний запрос': await serve(dir, { NUXT_PUBLIC_ONE_MORE_STEP: 'true' }),
        'без сжатия': uncompressed,
      },
      ['first-screen', 'plain'],
    )

    const numbers = await accepted.json()
    numbers[SIGN_IN].js += 10
    numbers[ORDERS].js -= 3.5
    numbers[ORDERS].css += 3.5
    await accepted.write(JSON.stringify(numbers))
    shifted = await measured({ исправный: host, webkit: host })
  }, 300_000)

  afterAll(async () => {
    await Promise.all(cleanups.map((cleanup) => cleanup()))
  })

  const of = ({ tests }: Omit<PlaywrightRun, 'code'>, project: string): Outcome[] =>
    tests.filter((outcome) => outcome.project === project)

  test('страницы нет в файле — красный с замером, сам файл не пишется', () => {
    expect(missing.tests.map(({ title, status }) => [title, status])).toEqual([
      [SIGN_IN, 'failed'],
      [ORDERS, 'failed'],
    ])
    for (const { errors } of missing.tests) expect(errors).toMatch(/нет в \.\/first-screen\.json, пришло \{"js":\d/u)
    /* Адрес, который вернул `prepare`. */
    expect(missing.tests[1]?.errors).toContain('\n  1. /orders/second\n')
    expect(isWrittenSilently).toBe(false)
  })

  test('команда из сообщения принимает числа и говорит, какие и что было прежде', () => {
    expect(accepting.tests.map(({ title, status }) => [title, status])).toEqual([
      [SIGN_IN, 'passed'],
      [ORDERS, 'passed'],
    ])
    for (const { title, notes } of accepting.tests) {
      expect(notes).toContain(`${title}: принято {"js":`)
      expect(notes).toContain(', прежде не было')
    }
  })

  test.each(['исправный', 'без перехвата'])('принятое проходит: стенд %s', (stand) => {
    const outcomes = of(broken, stand)
    expect(outcomes.map(({ title }) => title)).toEqual([SIGN_IN, ORDERS])
    for (const { status, errors } of outcomes) expect({ status, errors }).toEqual({ status: 'passed', errors: '' })
  })

  test.each([
    ['графики в общем чанке', /^js: \+30\.\d КБ, пришло \d+\.\d, принято \d+(?:\.\d)?$/mu],
    ['лишние значки', /^js: \+10\.\d КБ, пришло \d+\.\d, принято \d+(?:\.\d)?$/mu],
    ['лишний запрос', /^ждёт подряд 5, принято 4\n(?:.*\n){4} {2}4\. \/api\/settings$/mu],
    ['без сжатия', /^js: \+1\d\d\.\d КБ, пришло \d+\.\d, принято \d+(?:\.\d)?$/mu],
  ])('%s — красный на обеих страницах', (stand, problem) => {
    const outcomes = of(broken, stand)
    expect(outcomes.map(({ title }) => title)).toEqual([SIGN_IN, ORDERS])
    for (const { status, errors } of outcomes) {
      expect(errors).toMatch(problem)
      expect(status).toBe('failed')
    }
  })

  test('сообщение называет самые тяжёлые файлы, и первым — общий чанк', () => {
    const [outcome] = of(broken, 'графики в общем чанке')
    const heaviest = /^Самое тяжёлое:\n +(?<kb>[\d.]+) КБ {2}(?<path>\S+)$/mu.exec(outcome?.errors ?? '')?.groups
    expect(heaviest?.path).toMatch(/^\/_nuxt\/\S+\.js$/u)
    expect(Number(heaviest?.kb)).toBeGreaterThan(80)
  })

  test('легче — тоже красный, а в пределах 4 КБ — нет', () => {
    const [signIn, orders] = of(shifted, 'исправный')
    expect(signIn?.errors).toMatch(/^js: -10\.0 КБ/mu)
    expect(signIn?.status).toBe('failed')
    expect(orders).toMatchObject({ status: 'passed', errors: '' })
  })

  test('другой движок пропускается с причиной', () => {
    const outcomes = of(shifted, 'webkit')
    expect(outcomes.map(({ status }) => status)).toEqual(['skipped', 'skipped'])
    for (const { notes } of outcomes) expect(notes).toContain('только у Chromium')
  })

  test('вес — байты сжатых файлов; значки и шрифт в счёте, отложенное до простоя и отчёты — нет', async () => {
    const assets = join(dir, '.output/public')
    const names = await readdir(join(assets, '_nuxt'))
    const scripts = names.filter((name) => name.endsWith('.js'))
    const chunkOf = async (name: string, kb: number): Promise<string> => {
      const texts = await Promise.all(scripts.map((script) => Bun.file(join(assets, '_nuxt', script)).text()))
      return `/_nuxt/${String(scripts[texts.findIndex((text) => text.includes(randomText(name, kb)))])}`
    }
    const tracker = await chunkOf('tracker', 20)
    /* Обычное открытие просит и их: иначе проверка ничего не держала бы. */
    const page = await browser.newPage()
    const asked: string[] = []
    page.on('request', (request) => asked.push(pathOf(request.url())))
    await page.goto(host + SIGN_IN, { waitUntil: 'networkidle' })
    await page.close()
    expect(asked).toContain(tracker)
    expect(asked.filter((path) => path === '/api/reports')).toHaveLength(2)

    const screen = await measure(host + SIGN_IN, 'input')

    const code = screen.files.filter(({ kind }) => kind === 'js' || kind === 'css')
    for (const { url, kb } of code) {
      const file = join(assets, pathOf(url))
      expect([url, kb * 1024]).toEqual([url, statSync(existsSync(`${file}.br`) ? `${file}.br` : file).size])
    }
    expect(chainOf(screen)).toContain(`4 ${await chunkOf('icons', 6)}`)
    expect(code.map(({ url }) => pathOf(url))).not.toContain(tracker)
    const others = screen.files.filter((file) => !code.includes(file))
    expect(others.map(({ kind, step, url }) => [kind, step, pathOf(url)])).toEqual([
      ['html', 1, SIGN_IN],
      ['other', 3, '/api/session'],
      ['font', 4, '/brand.woff2'],
    ])
    expect(screen).toMatchObject({ steps: 4, font: 8 })
  })

  test('экран не появился — ошибка называет адрес, на котором страница осталась', async () => {
    const error = await signedOut
    expect(String(error)).toContain(`«tbody tr» нет на экране ${host}${SIGN_IN} спустя 20 с`)
    expect(String(error)).toContain('3. /api/session')
  })

  test('скрипт для живого адреса показывает потерянное сжатие', async () => {
    const script = join(import.meta.dir, '../../scripts/first-screen.ts')
    const { code, output } = await run(dir, ['bun', script, host + SIGN_IN, 'input', uncompressed + SIGN_IN, 'input'])
    const lost = Array.from(output.matchAll(/лишнего (?<percent>[\d.]+) %/gu), ({ groups }) => Number(groups?.percent))
    expect(code).toBe(0)
    expect(lost).toHaveLength(2)
    expect(lost[0]).toBe(0)
    expect(lost[1]).toBeGreaterThan(100)
    expect((await run(dir, ['bun', script, host])).code).toBe(1)
  })
})

type Subscribe = (event: string, listener: (payload: object) => void) => CDPSession

describe('что считается ожиданием', () => {
  test.each([
    ['ответы друг за другом', '/landed', ['1 /landed', '2 /api/data']],
    ['переадресация — ещё одно', '/moved', ['1 /moved', '2 /landed', '3 /api/data']],
    ['на другой странице счёт продолжается', '/leaving', ['1 /leaving', '2 /api/session', '3 /landed', '4 /api/data']],
    [
      'запросы вразнобой, но без ожидания, — одно',
      '/apart',
      ['1 /apart', '2 /api/session', '3 /api/data', '3 /api/soon'],
    ],
    ['отменённый запрос — нет', '/cancelled', ['1 /cancelled', '2 /api/data']],
    ['ответ, который подменил тест, — да', '/mocked', ['1 /mocked', '2 /api/mocked', '3 /api/data']],
    ['попросил сам экран — да, а что дальше — нет', '/more', ['1 /more', '2 /api/data', '3 /api/more']],
    ['prefetch — нет, пока файл не понадобился экрану', '/menu', ['1 /menu', '2 /api/data', '3 /menu.js']],
  ])('%s', async (_name, path, chain) => {
    const screen = await measure(pages + path, 'input', (context) =>
      context.route('**/api/mocked', (route) => route.fulfill({ json: {} })),
    )
    expect(chainOf(screen)).toEqual(chain)
    expect(screen.steps).toBe(Number(chain.at(-1)?.split(' ')[0]))
  })

  /* На занятой машине браузер говорит об остановке позже, чем о самом запросе и его отмене: до 70 мс на полутора тысячах запросов. */
  test.each([
    ['/apart', ['1 /apart', '2 /api/session', '3 /api/data', '3 /api/soon']],
    ['/cancelled', ['1 /cancelled', '2 /api/data']],
  ])('остановка запоздала — волны на %s те же', async (path, chain) => {
    const screen = await measure(pages + path, 'input', async (context) => {
      const open = context.newCDPSession.bind(context)
      context.newCDPSession = async (page) => {
        const cdp = await open(page)
        const on = cdp.on.bind(cdp) as Subscribe
        const late: Subscribe = (event, listener) =>
          on(event, (payload) => {
            const isLate =
              event === 'Fetch.requestPaused' && /\/api\/(?:data|cancelled)"/u.test(JSON.stringify(payload))
            if (isLate) setTimeout(listener, 200, payload)
            else listener(payload)
          })
        cdp.on = late as typeof cdp.on
        return cdp
      }
    })
    expect(chainOf(screen).toSorted()).toEqual(chain)
  })

  /* Кадры выдаёт сам тест: под нагрузкой они опаздывают, а бывает, что не приходят вовсе. */
  test.each([
    ['опоздал', '/observed', ['1 /observed', '2 /api/data', '2 /api/visible']],
    ['не пришёл', '/landed', ['1 /landed', '2 /api/data']],
  ])('кадр %s — волны те же', async (_name, path, chain) => {
    const args = ['--enable-begin-frame-control', '--run-all-compositor-stages-before-draw']
    const still = await chromium.launch({ args })
    try {
      const page = await still.newPage()
      const cdp = await page.context().newCDPSession(page)
      page.on('request', (request) => {
        if (path === '/observed' && request.url().endsWith('/api/data'))
          setTimeout(() => void cdp.send('HeadlessExperimental.beginFrame').catch(() => {}), 300)
      })
      expect(chainOf(await measureFirstScreen(page, pages + path, 'input')).toSorted()).toEqual(chain)
    } finally {
      await still.close()
    }
  })

  test('ответ без конца — ошибка называет его', async () => {
    expect(String(await endless)).toContain(`Ответ не кончился: ${pages}/api/endless`)
  })
})
