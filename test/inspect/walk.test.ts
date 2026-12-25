import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, type BrowserContext, chromium } from '@playwright/test'

import { main } from '../../src/cli/inspect.ts'
import { ofPage } from '../../src/test/inspect/steps/finding.ts'
import { STEPS } from '../../src/test/inspect/visit.ts'
import { limits, until } from '../../src/test/inspect/wait.ts'
import { type InspectOptions, type PagesOptions, walk } from '../../src/test/inspect/walk.ts'
import type { InspectWindow } from '../../src/test/inspect/window.ts'
import { startStand } from './stand/server.ts'

/* Crawl of a whole portal on the test stand without Nuxt: addresses, self-test, roles, what is checked only once.
   The page steps are checked by `act.test.ts`. */
setDefaultTimeout(300_000)

const HOME = process.cwd()
let browser: Browser
let dir: string

beforeAll(async () => {
  browser = await chromium.launch()
  dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-inspect-'))
  process.chdir(dir)
})
afterAll(async () => {
  process.chdir(HOME)
  await browser.close()
  await rm(dir, { recursive: true, force: true })
})
beforeEach(() => rm(join(dir, 'test'), { recursive: true, force: true }))

const signIn = (context: BrowserContext, role: string): Promise<void> =>
  context.addCookies([{ name: 'role', value: role, domain: '127.0.0.1', path: '/' }])

async function inspect(routes: string[], pages: Partial<PagesOptions> = {}, options: InspectOptions = {}) {
  const stand = startStand(routes)
  const log: string[] = []
  try {
    const report = await walk(
      browser,
      {
        stack: {
          host: stand.origin,
          assertReady: async () => {},
          previewEnv: () => ({}),
        },
        signIn,
        roles: { админ: 'admin' },
        ...pages,
      },
      { steps: [], log: (line) => log.push(line), ...options },
    )
    return { report, log, keys: report.causes.map(({ key }) => key), writes: stand.writes }
  } finally {
    await stand.stop()
  }
}

describe('адреса', () => {
  test('карточку находит по строке таблицы, а страницу входа смотрит гостем', async () => {
    const { report, log, keys } = await inspect(['/', '/orders', '/orders/:id()', '/auth/signin'])
    expect(report).toMatchObject({ pages: 4, failures: [], isComplete: true })
    expect(keys).not.toContainEqual(expect.stringContaining('увело со страницы'))
    expect(
      log.filter((line) => line.includes(' из 4 ')).map((line) => /из 4 (?<page>\S+):/u.exec(line)?.groups?.page),
    ).toEqual(expect.arrayContaining(['/', '/orders', '/orders/[id]', '/auth/signin']))
  })

  test('a card whose code is still loading after the click', async () => {
    const { report } = await inspect(['/stock-slow', '/orders/:id()'])
    expect(report).toMatchObject({ pages: 2, failures: [] })
  })

  test('a card behind a button of the second row: the first one heads a group', async () => {
    const { report } = await inspect(['/stock-grouped', '/orders/:id()'])
    expect(report).toMatchObject({ pages: 2, failures: [] })
  })

  test('a card behind a row whose first cell is a drag handle drawn without a button', async () => {
    const { report } = await inspect(['/stock-drag', '/orders/:id()'])
    expect(report).toMatchObject({ pages: 2, failures: [] })
  })

  test('a forwarding page is named with where it leads a signed-in user, not the sign-in a guest is sent to', async () => {
    const { report } = await inspect(['/do', '/ok-lists', '/auth/signin'])
    expect(report.causes).toContainEqual(expect.objectContaining({ text: 'увело со страницы: /do → /ok-lists' }))
  })

  test('a card behind a row whose first cell only unfolds it', async () => {
    const { report } = await inspect(['/stock', '/orders/:id()'])
    expect(report).toMatchObject({ pages: 2, failures: [] })
  })

  test('маршрут с переадресацией — не страница', async () => {
    const { report } = await inspect(['/ok-lists', '/clients => /ok-lists'])
    expect(report).toMatchObject({ pages: 1, failures: [] })
  })

  test('страница, на которую не ведёт ссылка, — не осмотрена, пока адрес не назовут', async () => {
    const lost = await inspect(['/', '/clients/:id()'])
    expect(lost.report.isComplete).toBe(false)
    expect(lost.report.failures).toEqual([expect.stringMatching(/^\/clients\/\[id\]: .*params/u)])
    const named = await inspect(['/', '/clients/:id()'], { params: () => ({ '/clients/[id]': '/ok-lists' }) })
    expect(named.report).toMatchObject({ pages: 2, failures: [] })
  })

  test('строки таблиц нажимает, а данных не трогает', async () => {
    const { report, writes } = await inspect(['/', '/clients', '/clients/:id()'])
    expect(report.failures).toEqual([expect.stringContaining('/clients/[id]')])
    expect(writes).toEqual([])
  })

  test('развилка названа вместе с адресом, куда уводит, а названная в ignore — не осматривается', async () => {
    const { report, keys } = await inspect(['/fork', '/ok-lists'])
    expect(keys).not.toContainEqual(expect.stringContaining('сбой чтения сессии'))
    expect(report.causes).toContainEqual(
      expect.objectContaining({
        key: 'увело со страницы | /fork | страница',
        text: 'увело со страницы: /fork → /ok-lists',
      }),
    )
    const ignored = await inspect(['/fork', '/ok-lists'], { ignore: ['/fork'] })
    expect(ignored.report).toMatchObject({ pages: 1, failures: [], isComplete: true })
    expect(ignored.keys).not.toContainEqual(expect.stringContaining('/fork'))
  })

  test('--only осматривает одну страницу: по имени или по готовому адресу', async () => {
    for (const only of ['/orders/[id]', '/orders/42']) {
      const { report } = await inspect(['/', '/orders', '/orders/:id()'], {}, { only })
      expect(report).toMatchObject({ pages: 1, failures: [], isComplete: false })
    }
    await expect(inspect(['/', '/orders'], {}, { only: '/ordres' })).rejects.toThrow(
      'нет страницы /ordres; есть: /, /orders',
    )
  })
})

describe('deadlines', () => {
  const usual = { ...limits }
  afterEach(() => void Object.assign(limits, usual))

  test('a step that never ends is named, and the next one gets a fresh window', async () => {
    const stuck = new Set<InspectWindow>()
    const { report, keys } = await inspect(
      ['/ok-lists'],
      {},
      {
        steps: [
          {
            name: 'first',
            window: 'телефон',
            /* Not from the start: a busy machine takes its time to open the page. */
            async run() {
              limits.stepMs = 5_000
              return []
            },
          },
          {
            name: 'endless',
            window: 'телефон',
            run(window) {
              limits.stepMs = usual.stepMs
              stuck.add(window)
              return new Promise(() => {})
            },
          },
          {
            name: 'next',
            window: 'телефон',
            run: async (window) => [ofPage(stuck.has(window) ? 'the stuck window' : 'a fresh window', '')],
          },
        ],
      },
    )
    expect(report.failures).toEqual(['/ok-lists, endless: не кончилось за 5 с'])
    expect(keys).toContain('a fresh window | /ok-lists | страница')
    expect(report.isComplete).toBe(false)
  })

  test('a sign-in that never ends does not hold the walk', async () => {
    limits.walkMs = () => 50
    const endless = inspect(['/ok-lists'], { signIn: () => new Promise(() => {}) })
    await expect(endless).rejects.toThrow('поиск адресов: не кончилось за 0.05 с')
  })

  test('a role that cannot sign in is named', async () => {
    limits.restMs = 3_000
    limits.walkMs = (pages) => (pages === 0 ? usual.walkMs(0) : 0)
    const { report } = await inspect(['/ok-lists'], {
      roles: { админ: 'admin', менеджер: 'manager' },
      signIn: (context, role) => (role === 'manager' ? new Promise(() => {}) : signIn(context, role)),
    })
    expect(report.failures).toContain('роль менеджер: не кончилось за 3 с')
    expect(report.isComplete).toBe(false)
  })

  test('a window that does not close holds nobody', async () => {
    limits.closeMs = 50
    const { report } = await inspect(
      ['/ok-lists'],
      {},
      {
        steps: [
          {
            name: 'телефон',
            window: 'телефон',
            async run(window) {
              window.close = () => new Promise(() => {})
              return []
            },
          },
        ],
      },
    )
    expect(report).toMatchObject({ pages: 1, failures: [] })
  })

  test('посев, который не кончается, обхода не держит', async () => {
    limits.walkMs = () => 50
    await Bun.write(
      join(dir, 'test/pages.ts'),
      `export default {
        stack: { host: 'http://127.0.0.1:1', assertReady: async () => {}, previewEnv: () => ({}) },
        seed: () => new Promise(() => {}),
      }`,
    )
    await expect(main([])).rejects.toThrow('seed: не кончилось за 0.05 с')
  })

  test('вышел срок обхода — страницы, до которых не дошли, названы', async () => {
    limits.walkMs = (pages) => (pages === 0 ? usual.walkMs(0) : -1)
    const { report } = await inspect(
      ['/orders', '/ok-lists'],
      {},
      {
        steps: [{ name: 'телефон', window: 'телефон', run: async () => [] }],
      },
    )
    expect(report.failures.toSorted()).toEqual([
      '/ok-lists, телефон: срок обхода вышел',
      '/orders, телефон: срок обхода вышел',
    ])
  })
})

test('a window closed before the answer came does not fail the walk', async () => {
  const { report } = await inspect(
    ['/ok-lists'],
    {},
    {
      steps: [
        {
          name: 'телефон',
          window: 'телефон',
          /* The answer that is stretched is fetched here, not by the page. */
          async run(window) {
            window.faults = { data: 'длинно' }
            await window.page.evaluate(() => void fetch('/api/never'))
            expect(await until(() => window.asked.includes('GET /api/never'), 5_000)).toBe(true)
            return []
          },
        },
      ],
    },
  )
  expect(report.failures).toEqual([])
})

describe('signing in', () => {
  test('a refusal is an error, not a walk as a guest', async () => {
    const refused = { ok: () => false, status: () => 400, url: () => '/api/dev-login' }
    await expect(inspect(['/ok-lists'], { signIn: async () => refused })).rejects.toThrow(
      'вход не удался: 400 /api/dev-login',
    )
  })

  test('one at a time and once per role: the windows of a role share its session', async () => {
    let [now, most] = [0, 0]
    const roles: string[] = []
    const { report } = await inspect(['/', '/ok-lists', '/orders', '/salary'], {
      roles: { админ: 'admin', менеджер: 'manager', наблюдатель: 'observer' },
      async signIn(context, role) {
        roles.push(role)
        now += 1
        most = Math.max(most, now)
        await Bun.sleep(50)
        now -= 1
        await signIn(context, role)
      },
    })
    expect(report.failures).toEqual([])
    expect(most).toBe(1)
    expect(roles.toSorted()).toEqual(['admin', 'manager', 'observer'])
    /* The manager's windows are signed in: the server refuses them. */
    expect(report.causes).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('403 GET /api/salary') }),
    )
  })
})

describe('axe', () => {
  const steps = STEPS.filter(({ name }) => name === 'телефон')

  test('colours below the first screen of a fixed shell', async () => {
    const { keys } = await inspect(['/pale-below'], {}, { steps })
    expect(keys).toContain('не прочесть | * | #fdfdfd на #ffffff')
  })

  test('the viewport is one cause for the whole portal', async () => {
    const { report } = await inspect(['/no-zoom', '/no-zoom-dark'], {}, { steps })
    const causes = report.causes.filter(({ key }) => key.startsWith('страницу нельзя увеличить'))
    expect(causes.map(({ key, pages }) => [key, pages])).toEqual([
      ['страницу нельзя увеличить | * | meta[name=viewport]', ['/no-zoom', '/no-zoom-dark']],
    ])
  })
})

test('запрос, об отказе которого молчат, — одна причина на все страницы', async () => {
  const { keys } = await inspect(['/silent-one'], {}, { steps: STEPS.filter(({ name }) => name === 'сбои чтения') })
  expect(keys).toContain('сбой одного запроса: молчит | * | /api/debts')
})

describe('самопроверка', () => {
  test('ослепшее правило останавливает осмотр и названо', async () => {
    await expect(inspect(['/blinding'])).rejects.toThrow(
      'самопроверка: на /blinding правила не увидели вставленной поломки: видно только под мышью',
    )
  })

  test.each([
    ['inside a shell out of the flow and without one', '/ok-shell', '/ok-clip'],
    ['in a row and in a column of flex', '/ok-row', '/ok-column'],
    ['without a theme', '/ok-themeless', '/ok-lists'],
    ['on a long page of cards', '/ok-cards', '/ok-lists'],
  ])('every plant is seen on clean pages: %s', async (_, first, second) => {
    const { log } = await inspect([first, second])
    expect(log[0]).toBe(`Самопроверка: на ${first} и ${second} увидели каждую вставленную поломку`)
  })

  test('не прошла — прежнего отчёта нет: его приняли бы за новый', async () => {
    await inspect(['/ok-lists'])
    const report = join(dir, '.tmp/inspect/pages.json')
    expect(existsSync(report)).toBe(true)
    await expect(inspect(['/blinding'])).rejects.toThrow('самопроверка')
    expect(existsSync(report)).toBe(false)
  })

  test('шаги, которым не нашлось дела, названы: молчание осмотра бывает и слепотой', async () => {
    const steps = STEPS.filter(({ name }) => ['телефон', 'поиск', 'вкладки', 'форма', 'сбои чтения'].includes(name))
    const { report } = await inspect(['/ok-form', '/ok-lists'], {}, { steps })
    expect(report.untried).toEqual(['поиск', 'вкладки'])
  })
})

describe('раз на портал', () => {
  test('сбой чтения сессии, который выбрасывает со страницы, и страница «не найдено» не по-русски', async () => {
    const { keys } = await inspect(['/session-kick', '/auth/signin'])
    expect(keys).toEqual([
      'сбой чтения сессии выбросил со страницы | /session-kick | страница',
      'страница «не найдено» не по-русски | адрес, которого нет | страница',
    ])
  })

  test('страница, которая при сбое сессии осталась, — не находка', async () => {
    const { keys } = await inspect(['/session-stay', '/auth/signin'])
    expect(keys).toEqual(['страница «не найдено» не по-русски | адрес, которого нет | страница'])
  })

  test('роль открыла страницу, а запрос ей отказан', async () => {
    const { report } = await inspect(['/salary'], { roles: { админ: 'admin', менеджер: 'manager' } })
    expect(report.causes).toContainEqual(
      expect.objectContaining({
        key: 'страница роли открыта, а запрос отказан | * | # GET /api/salary',
        text: 'страница роли открыта, а запрос отказан: 403 GET /api/salary — менеджер',
        weight: 1,
      }),
    )
  })

  test('a page that turns the role away may refuse its request', async () => {
    const { report, keys } = await inspect(['/payroll', '/ok-lists'], {
      roles: { админ: 'admin', менеджер: 'manager' },
    })
    expect(report.failures).toEqual([])
    expect(keys).not.toContainEqual(expect.stringContaining('страница роли открыта'))
  })
})

describe('pictures', () => {
  const steps = STEPS.filter(({ name }) => name === 'телефон')

  /* Pixels of the green button in a picture: the crop is around the element, wherever it was on the page. */
  async function greenIn(file: string): Promise<number> {
    const page = await browser.newPage()
    const data = Buffer.from(await Bun.file(file).arrayBuffer()).toString('base64')
    const count = await page.evaluate(async (base64) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      Object.assign(canvas, { width: image.width, height: image.height })
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height)
      let green = 0
      for (let at = 0; at < pixels.length; at += 4) if (pixels[at + 1] === 170 && pixels[at] === 0) green += 1
      return green
    }, data)
    await page.close()
    return count
  }

  test('one crop of each new cause around its element, none of a known one or of the self-test', async () => {
    const known = 'подпись усечена | /title-truncated | main > h1'
    await Bun.write(join(dir, 'test/known-findings.json'), JSON.stringify({ [known]: { reason: 'решено' } }))
    await Bun.write(join(dir, '.tmp/inspect/pictures/pages/old.png'), 'of an earlier run')
    const { report } = await inspect(['/below-fold', '/glued-rows', '/title-truncated'], {}, { steps })
    const pictures = new Map(report.causes.map(({ key, picture }) => [key.split(' | ')[0]!, picture]))
    /* The one about the address that does not exist has no element to show. */
    expect([...pictures.keys()].toSorted()).toEqual([
      'за краем',
      'подпись усечена',
      'слова слиплись',
      'страница «не найдено» не по-русски',
    ])
    expect([pictures.get('подпись усечена'), pictures.get('страница «не найдено» не по-русски')]).toEqual([
      undefined,
      undefined,
    ])
    const taken = [pictures.get('за краем'), pictures.get('слова слиплись')].map((picture) => String(picture))
    expect(await greenIn(taken[0]!)).toBeGreaterThan(1_000)
    const files = readdirSync(join(dir, '.tmp/inspect/pictures/pages')).map(
      (name) => `.tmp/inspect/pictures/pages/${name}`,
    )
    expect(files.toSorted()).toEqual(taken.toSorted())
  })
})
