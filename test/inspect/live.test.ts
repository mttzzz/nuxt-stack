import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { mkdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, chromium } from '@playwright/test'
import postgres from 'postgres'

import type { Report } from '../../src/test/inspect/findings.ts'
import { type LiveReport, openProof } from '../../src/test/inspect/live/proof.ts'
import { WINDOWS } from '../../src/test/inspect/visit.ts'
import { limits, until } from '../../src/test/inspect/wait.ts'
import { type InspectOptions, walk } from '../../src/test/inspect/walk.ts'
import { openWindow } from '../../src/test/inspect/window.ts'
import { stackAddress } from '../../src/test/stack/address.ts'
import { isGate, RELAY_KEY, startGate } from '../../src/test/stack/gate.ts'
import type { TestStack } from '../../src/test/stack/index.ts'
import { processesOf } from '../../src/test/stack/processes.ts'
import { READS_PATH, ROUTE_HEADER } from '../../src/test/stack/reads.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { freePort, runCli, type Running, startCli } from '../stack/helpers/process.ts'

/* A portal on its own stand, as `nuxt-stack inspect` meets it: the build, the migrator, the gate and Centrifugo are started by the stand. */
setDefaultTimeout(300_000)

const saved = { cwd: process.cwd(), dbBase: process.env.HOSTSTACK_DB_BASE }
const dbBase = `${saved.dbBase ?? 'nuxt_stack'}_live`
let dir: string
let browser: Browser
let stack: TestStack
let sql: postgres.Sql
let env: Record<string, string>
let holder: Running

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/live'),
    project: ['@tanstack', 'centrifuge', 'drizzle-orm', 'postgres', 'typescript', '@types'],
  })
  await mkdir(join(dir, 'node_modules/.bin'))
  await symlink(join(dir, 'node_modules/nuxt/bin/nuxt.mjs'), join(dir, 'node_modules/.bin/nuxt'))
  /* The messages reach the tabs late, as on a busy machine: nothing may be judged by the time that has passed. */
  await Bun.write(join(dir, '.env.test'), 'BETTER_AUTH_SECRET=dummy\nNUXT_STACK_STAND_LATE_MS=500\n')
  env = { HOSTSTACK_DB_BASE: dbBase, FIXTURE_PORT: String(await freePort()) }
  holder = startCli(dir, ['test:server'], env)
  await holder.printed('preview ready')
  Object.assign(process.env, env)
  process.chdir(dir)
  /* Of the package as the portal has it: the stand is accepted by the fingerprint of its sources. */
  stack = ((await import(join(dir, 'test/stack.ts'))) as { default: TestStack }).default
  await stack.assertReady()
  sql = postgres(stack.postgresUrl, { max: 1, onnotice: () => {} })
  browser = await chromium.launch()
}, 300_000)

afterAll(async () => {
  await browser?.close()
  await sql?.end()
  await runCli(dir, ['test:down'], env)
  process.chdir(saved.cwd)
  if (saved.dbBase === undefined) delete process.env.HOSTSTACK_DB_BASE
  else process.env.HOSTSTACK_DB_BASE = saved.dbBase
  await removeFixture(dir)
  const admin = postgres(stackAddress(0, '').postgresUrlFor('postgres'), { max: 1, onnotice: () => {} })
  await admin.unsafe(`drop database if exists "${dbBase}_w1" with (force)`)
  await admin.end()
})

async function inspect(options: InspectOptions = {}, cookie = ''): Promise<Report> {
  return walk(
    browser,
    {
      stack,
      signIn: (context, user) =>
        context.addCookies(
          [`user=${user}`, cookie].filter(Boolean).map((pair) => {
            const [name = '', value = ''] = pair.split('=')
            return { name, value, url: stack.host }
          }),
        ),
      roles: { админ: 'admin', менеджер: 'manager' },
    },
    { steps: [], ...options },
  )
}

const data = async (): Promise<unknown> => {
  const names = [
    'people',
    'partners',
    'claims',
    'comments',
    'payments',
    'tasks',
    'teams',
    'members',
    'seats',
    'drafts',
    'visits',
    'remarks',
    'shifts',
    'audit',
  ]
  /* When a row was last written is the business of the trigger of the project. */
  const rows = names.map(async (name) => [
    name,
    await sql.unsafe(`select to_jsonb(t) - 'updated_at' as row from ${name} t order by 1`).then((found) => [...found]),
  ])
  return Object.fromEntries(await Promise.all(rows))
}

const LIES = [
  /* A table nobody is told of, under a query that says it is live. */
  'живая страница читает таблицу без сообщений | * | audit ← ["claims"]: админ, менеджер',
  /* A manager sees every claim and hears of the own ones alone; the number of claims is a sight of them too. */
  /* A `GET` that writes what it reads. */
  'страница будит сама себя | * | looks ← ["looks"]: админ, менеджер',
  'страница не узнаёт об изменении | * | claims ← ["claims"]: менеджер',
  'страница не узнаёт об изменении | * | claims ← ["overview"]: менеджер',
  'страница не узнаёт об изменении | * | claims ← ["paid"]: менеджер',
  /* A right: without it the person is nobody. The other one is answered with `realtime.end`, and that is heard. */
  'страница не узнаёт об изменении | * | members ← ["rights"]: админ, менеджер',
  /* A circle nobody is in. */
  'страница не узнаёт об изменении | * | partners ← ["partners"]: админ, менеджер',
  'страница не узнаёт об изменении | * | people ← ["people"]: менеджер',
  /* The remark of the south was told to its office, which it does not name itself. */
  'страница не узнаёт об изменении | * | remarks ← ["remarks","south?wrong"]: админ, менеджер',
  /* The tab was told, but the row is of a day the query does not name. */
  'страница не узнаёт об изменении | * | shifts ← ["days","mixed"]: админ, менеджер',
  /* A table of links, whose messages do not say which row it was: one's own is heard, another's is not. */
  'страница не узнаёт об изменении | * | teams ← ["teams"]: админ, менеджер',
  /* The tab was told, but not through the circle the query names. */
  'страница не узнаёт об изменении | * | visits ← ["offices","north?wrong"]: админ, менеджер',
  'страница услышала, но не перечитала | * | ["people"]: админ',
  /* A view, a join, a function. */
  'таблица не названа в live | * | comments ← ["overview"]: админ, менеджер',
  'таблица не названа в live | * | partners ← ["claims"]: админ, менеджер',
  'таблица не названа в live | * | payments ← ["paid"]: админ, менеджер',
  /* A list of `/tables`; another page with the same address is honest. */
  'таблица не названа в live | * | shifts ← ["useList","/api/feed"]: админ, менеджер',
]
const SILENT = 'живые данные'
const linesOf = ({ causes }: Report): string[] =>
  causes.map(
    ({ key, steps }) =>
      `${key}: ${steps.map((step) => (step === SILENT ? 'админ' : step.replace(`${SILENT}, роль `, ''))).join(', ')}`,
  )

describe('живые данные', () => {
  test('каждая ложь найдена, о честных страницах молчит, данные стенда прежние', async () => {
    const before = await data()
    const report = await inspect()
    expect(report.failures).toEqual([])
    expect(linesOf(report)).toEqual(LIES)
    expect(report.causes.map(({ text }) => text)).toEqual(
      expect.arrayContaining([
        'живая страница читает таблицу без сообщений: audit ← ["claims"] — её читает GET /api/claims, а в defineTables о ней «nobody looks at it live»: изменится — страница не узнает; нужен watch',
        'страница не узнаёт об изменении: claims ← ["paid"] — изменилась строка claims 3, прибавилась такая же: ответ /api/paid уже другой, а вкладке не сказали',
        expect.stringContaining(
          'ответ /api/offices/north?wrong уже другой, но сказали о ней через group/office-north, а в live назван group/office-south',
        ),
        expect.stringMatching(
          /изменилась строка shifts 703, .*: ответ \/api\/days\/mixed уже другой, но сказали, что она на 2027-01-15.*, а в live названы дни 2026-12-01…2026-12-31/u,
        ),
        expect.stringMatching(
          /изменилась строка remarks 803, .* уже другой, но сказали о ней через group\/office-south, а в live назван group\/office-north/u,
        ),
        'страница не узнаёт об изменении: members ← ["rights"] — изменилась строка members admin, столбец slug: ответ /api/rights уже 401, а вкладке не сказали',
        'таблица не названа в live: payments ← ["paid"] — её читает GET /api/paid, функция paid: изменится — страница не узнает; впишите в live',
      ]),
    )
    /* Several tabs walk at once. */
    expect({ ...report, notes: report.notes?.toSorted() }).toMatchObject({
      isComplete: true,
      notes: [
        '["days","march"]: ни одной из строк, взятых наугад, shifts в ответе не видно, говорить о них и не надо',
        '["offices","south"]: назван круг group/office-closed, а человек не в нём — перечитывается от любой строки visits',
        '["offices","west"]: ни одной из строк, взятых наугад, visits в ответе не видно, говорить о них и не надо',
        '["rights"]: ни одной из тронутых строк people в ответе не видно, говорить о них и не надо',
        '["tasks"]: названа people, а ответ её не читает — лишние перечитывания',
        'drafts: на стенде нет ни одной строки, проверить нечем',
        'живые данные: не проверено /staff, роль менеджер: увело на /',
        'живые данные: не проверено /wages, роль менеджер: маршрут сюда не пускает',
      ],
    })
    expect(await data()).toEqual(before)
  })

  test('a table that cannot be proven is named, and the others of its page are', async () => {
    const report = await inspect({ only: '/rights' }, 'broken=1')
    expect(report.failures).toEqual([
      '/rights, живые данные: ["rights"], таблица tasks: /api/rights ответил 500 — не проверено',
    ])
    expect(linesOf(report)).toEqual(['страница не узнаёт об изменении | * | members ← ["rights"]: админ'])
  })

  test('a push that the gate of the page refuses is no error, one refused from elsewhere is', async () => {
    const window = await openWindow(browser, { origin: stack.host, foreign: /(?!)/u, ...WINDOWS.компьютер })
    try {
      await window.page
        .context()
        .addCookies(['user', 'turned'].map((name) => ({ name, value: 'manager', url: stack.host })))
      await window.open('/')
      expect(await window.call('push', '/wages')).toBe(false)
      await window.open('/')
      await expect(window.call('push', '/desk')).rejects.toThrow('Нет доступа')
    } finally {
      await window.close()
    }
  })

  test('a list that says nothing of its tables is named', async () => {
    const window = await openWindow(browser, { origin: stack.host, foreign: /(?!)/u, ...WINDOWS.компьютер })
    try {
      await window.page.context().addCookies([{ name: 'user', value: 'manager', url: stack.host }])
      await window.open('/lists/silent')
      expect(await window.call('unnamedReads')).toEqual(['useList//api/feed'])
      await window.open('/lists/named')
      expect(await window.call('unnamedReads')).toEqual([])
    } finally {
      await window.close()
    }
  })

  test('a portal that listens to nobody is told so', async () => {
    const report = await inspect({ only: '/partners' }, 'deaf=1')
    expect(report.failures).toEqual([])
    expect(linesOf(report)).toEqual(['вкладка не слушает живые сообщения | * | provideRealtime: админ'])
  })
})

describe('deadlines of the proof', () => {
  const usual = { ...limits }
  afterEach(() => void Object.assign(limits, usual))
  const locks = () =>
    sql<Array<{ granted: boolean }>>`select granted from pg_locks where locktype = 'advisory' and classid = 1853057390
      and database = (select oid from pg_database where datname = current_database())`

  /** The proof of live data alone, one tab, page after page. `held`: the locks of the inspection left when the walk has ended; `atOpen`: how
   *  many were held when each tab was opened. */
  async function prove(
    paths: readonly string[],
    { cookie = '', walkMs = 120_000 } = {},
  ): Promise<{ report: LiveReport; held: readonly { granted: boolean }[]; atOpen: readonly number[] }> {
    const proof = (await openProof(stack))!
    const atOpen: number[] = []
    try {
      await proof.walk({
        role: '',
        addresses: paths.map((path) => ({ page: path, path })),
        async open() {
          atOpen.push((await locks()).length)
          const window = await openWindow(browser, {
            origin: stack.host,
            foreign: /(?!)/u,
            ...WINDOWS.компьютер,
            isLive: true,
          })
          await window.page.context().addCookies(
            ['user=admin', cookie].filter(Boolean).map((pair) => {
              const [name = '', value = ''] = pair.split('=')
              return { name, value, url: stack.host }
            }),
          )
          return window
        },
        pool: 1,
        deadline: Date.now() + walkMs,
      })
      return { report: proof.report, held: [...(await locks())], atOpen }
    } finally {
      await proof.close()
    }
  }

  test('what a page waits for its turn is not its own time', async () => {
    limits.stepMs = 15_000
    /* The turn of `live/rows.ts`, as another inspection of the stand would hold it. */
    await sql`select pg_advisory_lock(1853057390, 1)`
    const proven = prove(['/tasks'])
    expect(await until(async () => (await locks()).some(({ granted }) => !granted), 30_000)).toBe(true)
    /* The real clock: what is checked is a deadline, with a browser and a database on the other side of it. */
    await Bun.sleep(limits.stepMs + 2_000)
    await sql`select pg_advisory_unlock(1853057390, 1)`

    expect([...(await proven).report.troubles]).toEqual([])
  })

  test('a turn that never comes is said so, and is not waited for any more', async () => {
    await sql`select pg_advisory_lock(1853057390, 1)`
    try {
      const { report, held } = await prove(['/tasks'], { walkMs: 15_000 })
      expect([...report.troubles]).toEqual([
        '/tasks, живые данные: очередь на строки стенда так и не подошла до конца срока обхода',
      ])
      /* Its own alone. */
      expect(held).toEqual([{ granted: true }])
    } finally {
      await sql`select pg_advisory_unlock(1853057390, 1)`
    }
  })

  test('a proof that has timed out stops: the next page is proven, nothing is held and no row stays changed', async () => {
    limits.stepMs = 15_000
    const before = await data()
    /* The server is slow to answer while a row of `/partners` stands changed. */
    const { report, held, atOpen } = await prove(['/partners', '/tasks'], { cookie: 'stuck=1' })

    expect([...report.troubles]).toEqual(['/partners, живые данные: не кончилось за 15 с'])
    /* The next page has a tab of its own, and gets it once the former one holds nothing. */
    expect(atOpen).toEqual([0, 0])
    expect(held).toEqual([])
    expect(await data()).toEqual(before)
  })
})

describe('стенд', () => {
  const gates = (): number => processesOf(dir).filter(({ argv }) => isGate(argv)).length

  test('a gate of the project is left to it, and a portal without live messages gets none', async () => {
    expect(await startGate(dir, { REALTIME_GATE_URL: 'http://127.0.0.1:1' })).toEqual({})
    expect(await startGate(join(dir, 'app'), {})).toEqual({})
  })

  test.each(['http_stream', 'sse'])('where the socket does not get through, the stand answers by %s', async (way) => {
    const context = await browser.newContext()
    const errors: string[] = []
    try {
      await context.addCookies(['user', 'turned'].map((name) => ({ name, value: 'manager', url: stack.host })))
      const page = await context.newPage()
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
      if (way === 'sse') await page.route('**/connection/http_stream', (route) => route.abort())
      await page.routeWebSocket('**/connection/websocket', (socket) => socket.close())
      const joined = page.waitForRequest((request) => new URL(request.url()).pathname === `/connection/${way}`)
      await page.goto(`${stack.host}/`)
      const response = await (await joined).response()
      expect([response?.status(), response?.headers()['content-type']]).toEqual([
        200,
        expect.not.stringContaining('html'),
      ])
      await Bun.sleep(1000)
      expect(errors.filter((text) => text.includes('MIME'))).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('the gate goes down with the stand, after a kill of its holder too', async () => {
    expect(gates()).toBe(2)
    holder.kill('SIGKILL')
    expect(await until(() => !processesOf(dir).some(({ pid }) => pid === holder.pid), 5_000)).toBe(true)
    await runCli(dir, ['test:down'], env)
    expect(gates()).toBe(0)
  })

  /* The last one: it takes the place of the stand's build. */
  test('a production build has nothing of the stand', async () => {
    const marks = [READS_PATH, ROUTE_HEADER, RELAY_KEY]
    const found = async (): Promise<string[]> => {
      const files = readdirSync(join(dir, '.output'), { recursive: true, withFileTypes: true }).filter((entry) =>
        entry.isFile(),
      )
      const texts = await Promise.all(files.map(({ parentPath, name }) => Bun.file(join(parentPath, name)).text()))
      return marks.filter((mark) => texts.some((text) => text.includes(mark)))
    }
    expect(await found()).toEqual(marks)
    await buildFixture(dir, {})
    expect(await found()).toEqual([])
  })
})
