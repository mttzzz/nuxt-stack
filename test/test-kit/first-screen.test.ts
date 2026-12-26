import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, type BrowserContext, type CDPSession, chromium } from 'playwright-core'

import { type FirstScreen, measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import { buildFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { randomText } from './fixtures/first-screen/random-text.ts'
import { installProject, type Outcome, type PlaywrightRun, readReport, run, runPlaywright } from './project.ts'

/* A real Nuxt build, its server and the project's test under real Playwright. The breakages are the ones
   the check exists for: a test stand for each. */

setDefaultTimeout(60_000)

const pathOf = (url: string) => new URL(url).pathname
/** Waits in order: `1 /orders`. Order within one wait means nothing. */
const chainOf = ({ files }: FirstScreen) => files.map(({ step, url }) => `${String(step)} ${pathOf(url)}`).toSorted()

/* Pages with a single script: each one makes network requests in its own order. */
const show = "document.body.append(document.createElement('input'))"
const site: Record<string, string> = {
  '/landed': `await fetch('/api/data'); ${show}`,
  /* Leaves a little later: by then the first request is already paused and waiting for the wave rather than racing the navigation. */
  '/leaving': `
    await fetch('/api/session')
    fetch('/api/unsent')
    await new Promise((done) => setTimeout(done, 20))
    location.replace('/landed')
    setTimeout(() => fetch('/api/abandoned'), 5)`,
  '/apart': `
    await fetch('/api/session').then((response) => response.json())
    setTimeout(() => fetch('/api/soon').then(() => ${show}), 90)
    await fetch('/api/data')`,
  '/cancelled': `
    const stop = new AbortController()
    fetch('/api/cancelled', { signal: stop.signal }).catch(() => {})
    setTimeout(() => stop.abort(), 50)
    await fetch('/api/data')
    ${show}`,
  '/pristine': `
    const frame = document.body.appendChild(document.createElement('iframe'))
    const own = frame.contentWindow.fetch.bind(window)
    frame.remove()
    await own('/api/data')
    ${show}`,
  '/mocked': `await fetch('/api/mocked'); await fetch('/api/data'); ${show}`,
  '/more': `await fetch('/api/data'); ${show}; fetch('/api/more').then(() => fetch('/api/later'))`,
  '/menu': `await fetch('/api/data'); await import('/menu.js'); ${show}`,
  '/slow': `await fetch('/api/data'); ${show}; import('/slow.js')`,
  '/cross': `
    const neighbour = location.origin.replace('127.0.0.1', 'localhost')
    await fetch(neighbour + '/api/data', { headers: { 'x-own': '1' } })
    ${show}`,
  '/worker': `
    new Worker('/worker.js').onmessage = () => {
      const own = new Worker(URL.createObjectURL(new Blob(['postMessage(1)'])))
      own.onmessage = () => fetch('/api/data').then(() => ${show})
    }`,
  '/stream': `
    new EventSource('/api/endless')
    new Audio('/api/endless')
    await fetch('/api/data')
    ${show}`,
  '/live': `
    const live = new WebSocket(location.origin.replace('http', 'ws') + '/api/live')
    live.onmessage = () => fetch('/api/news')
    await new Promise((done) => { live.onopen = done })
    await fetch('/api/data')
    ${show}`,
  '/observed': `
    fetch('/api/data')
    new IntersectionObserver((_, observer) => {
      observer.disconnect()
      fetch('/api/visible').then(() => ${show})
    }).observe(document.body.appendChild(document.createElement('p')))`,
  '/endless': "fetch('/api/endless')",
  '/bare': "fetch('/api/data')",
}
/* The session arrives in the middle of the wait for quiet, and the last wave's code when the screen is already visible. */
const DELAYS: Record<string, number> = { '/api/session': 60, '/slow.js': 300 }

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }

const siteServer = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  /* Something has just happened in the portal. */
  websocket: { open: (socket) => void socket.send('news'), message() {} },
  async fetch(request, server) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/live') return server.upgrade(request) ? undefined : new Response(null, { status: 400 })
    if (pathname === '/moved') return Response.redirect(new URL('/landed', request.url).href, 302)
    if (pathname === '/api/endless') {
      const isEvents = request.headers.get('accept') === 'text/event-stream'
      return new Response(new ReadableStream({ start: (sink) => sink.enqueue('…') }), {
        headers: { 'content-type': isEvents ? 'text/event-stream' : 'audio/wav' },
      })
    }
    /* The page being left has time to request more. */
    await Bun.sleep(DELAYS[pathname] ?? 30)
    if (pathname.endsWith('.js')) {
      const code = pathname === '/worker.js' ? "fetch('/api/data').then(() => postMessage(1))" : 'export default 1'
      return new Response(code, { headers: { 'content-type': 'text/javascript' } })
    }
    const script = site[pathname]
    if (script === undefined) return Response.json({}, { headers: cors })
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

/** A measurement in its own window: `prepare` runs before it. */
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
  const left: [page: string, measured: unknown][] = []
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
    /* As `bun install` sets it up: we run the command from the message as is. */
    await mkdir(join(dir, 'node_modules/.bin'), { recursive: true })
    await symlink('../@playwright/test/cli.js', join(dir, 'node_modules/.bin/playwright'))
    /* Not in parallel: two Nuxt builds double the memory use and save only seconds. */
    await buildFixture(own, {})
    await buildFixture(shared, { FIXTURE_SHARED_CHART: '1' })

    host = await serve(dir)
    /* A gateway that does not pass the compression request on to the server. */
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
    for (const file of await readdir(join(dir, '.tmp/first-screen'))) {
      left.push(await Bun.file(join(dir, '.tmp/first-screen', file)).json())
    }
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
    /* The address that `prepare` returned. */
    expect(missing.tests[1]?.errors).toContain('\n  1. /orders/second\n')
    expect(isWrittenSilently).toBe(false)
  })

  test('what was measured is left for `nuxt-stack check`, the numbers of the message', () => {
    expect(left.map(([page]) => page).toSorted()).toEqual([SIGN_IN, ORDERS].toSorted())
    for (const { title, errors } of missing.tests) {
      expect(errors).toContain(`пришло ${JSON.stringify(left.find(([page]) => page === title)?.[1])}`)
    }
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
    const texts = await Promise.all(scripts.map((script) => Bun.file(join(assets, '_nuxt', script)).text()))
    const chunkWith = (part: string) => `/_nuxt/${String(scripts[texts.findIndex((text) => text.includes(part))])}`
    /* The tracker and the page the link leads to. */
    const later = [chunkWith(randomText('tracker', 20)), chunkWith('/api/orders')]
    /* A normal open requests them too: otherwise the check would enforce nothing. */
    const page = await browser.newPage()
    const asked = (path: string, type: string) =>
      page.waitForRequest((request) => pathOf(request.url()) === path && request.resourceType() === type)
    await Promise.all([
      ...later.map((path) => asked(path, 'script')),
      asked('/api/reports', 'fetch'),
      asked('/api/reports', 'ping'),
      page.goto(host + SIGN_IN),
    ])
    await page.close()

    const screen = await measure(host + SIGN_IN, 'input')

    const code = screen.files.filter(({ kind }) => kind === 'js' || kind === 'css')
    for (const { url, kb } of code) {
      const file = join(assets, pathOf(url))
      expect([url, kb * 1024]).toEqual([url, statSync(existsSync(`${file}.br`) ? `${file}.br` : file).size])
    }
    expect(chainOf(screen)).toContain(`4 ${chunkWith(randomText('icons', 6))}`)
    expect(code.map(({ url }) => pathOf(url)).filter((path) => later.includes(path))).toEqual([])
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
    expect(String(error)).toContain(`${host}${SIGN_IN}: экран не готов за 20 с — нет «tbody tr»`)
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
    ['`fetch`, взятый из пустого фрейма, — да', '/pristine', ['1 /pristine', '2 /api/data']],
    ['ответ, который подменил тест, — да', '/mocked', ['1 /mocked', '2 /api/mocked', '3 /api/data']],
    ['попросил сам экран — да, а что дальше — нет', '/more', ['1 /more', '2 /api/data', '3 /api/more']],
    ['prefetch — нет, пока файл не понадобился экрану', '/menu', ['1 /menu', '2 /api/data', '3 /menu.js']],
    ['разрешение у чужого адреса (OPTIONS) — ещё одно', '/cross', ['1 /cross', '2 /api/data', '3 /api/data']],
    ['воркер и то, что просит он, — нет', '/worker', ['1 /worker', '2 /api/data']],
    [
      'a socket opens and says nothing: news of a neighbouring test are not the first screen',
      '/live',
      ['1 /live', '2 /api/data'],
    ],
    [
      'поток событий и звук — да, но конца их не ждём',
      '/stream',
      ['1 /stream', '2 /api/data', '2 /api/endless', '2 /api/endless'],
    ],
  ])('%s', async (_name, path, chain) => {
    const screen = await measure(pages + path, 'input', (context) =>
      context.route('**/api/mocked', (route) => route.fulfill({ json: {} })),
    )
    expect(chainOf(screen)).toEqual(chain)
    expect(screen.steps).toBe(Number(chain.at(-1)?.split(' ')[0]))
  })

  /* Events of one request come from two browser processes, and on a busy machine their order can be any:
     the pause event was up to 70 ms late over one and a half thousand requests. */
  test.each([
    [
      'остановка',
      'Fetch.requestPaused',
      '/api/data',
      '/apart',
      ['1 /apart', '2 /api/session', '3 /api/data', '3 /api/soon'],
    ],
    ['остановка отменённого', 'Fetch.requestPaused', '/api/cancelled', '/cancelled', ['1 /cancelled', '2 /api/data']],
    [
      'запрос, ждущий разрешения',
      'Network.requestWillBeSent',
      '"GET"',
      '/cross',
      ['1 /cross', '2 /api/data', '3 /api/data'],
    ],
  ])('опоздало событие «%s» — волны те же', async (_name, late, mark, path, chain) => {
    const screen = await measure(pages + path, 'input', async (context) => {
      const open = context.newCDPSession.bind(context)
      context.newCDPSession = async (page) => {
        const cdp = await open(page)
        const on = cdp.on.bind(cdp) as Subscribe
        const delayed: Subscribe = (event, listener) =>
          on(event, (payload) => {
            const text = JSON.stringify(payload)
            /* The announcement must be delayed less than the quiet period: the page sends it before it answers us. */
            const delay = event === 'Network.requestWillBeSent' ? 50 : 400
            if (event === late && text.includes('/api/') && text.includes(mark)) setTimeout(listener, delay, payload)
            else listener(payload)
          })
        cdp.on = delayed as typeof cdp.on
        return cdp
      }
    })
    expect(chainOf(screen)).toEqual(chain)
  })

  test('разрешение, полученное при входе, ожидания не прячет', async () => {
    const screen = await measure(`${pages}/cross`, 'input', async (context) => {
      const page = await context.newPage()
      await page.goto(`${pages}/cross`)
      await page.locator('input').waitFor()
    })
    expect(chainOf(screen)).toEqual(['1 /cross', '2 /api/data', '3 /api/data'])
  })

  test('в браузере с окном favicon — не ожидание', async () => {
    const full = await chromium.launch({ channel: 'chromium' })
    try {
      const page = await full.newPage()
      const cdp = await page.context().newCDPSession(page)
      /* The screen appears once the browser has requested the favicon: the measurement won't end before that. */
      cdp.on('Network.requestWillBeSent', ({ request }) => {
        if (pathOf(request.url) === '/favicon.ico') void page.evaluate(show)
      })
      await cdp.send('Network.enable')
      const screen = await measureFirstScreen(page, `${pages}/bare`, 'input')
      expect(chainOf(screen)).toEqual(['1 /bare', '2 /api/data'])
    } finally {
      await full.close()
    }
  })

  test('код последней волны пришёл не сразу — в вес он попал', async () => {
    const screen = await measure(`${pages}/slow`, 'input')
    expect(chainOf(screen)).toEqual(['1 /slow', '2 /api/data', '3 /slow.js'])
    expect(screen.js).toBeGreaterThan(0)
  })

  /* The test issues the frames itself: under load they are late, and sometimes they never arrive at all. */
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
      expect(chainOf(await measureFirstScreen(page, pages + path, 'input'))).toEqual(chain)
    } finally {
      await still.close()
    }
  })

  test('ответ без конца — ошибка называет его', async () => {
    expect(String(await endless)).toContain(`экран не готов за 20 с — не кончился ответ ${pages}/api/endless`)
  })
})
