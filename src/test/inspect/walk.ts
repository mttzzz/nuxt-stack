/* ОБХОД ПОРТАЛА: адреса, самопроверка, каждая страница, роли. Кончается сам: срок есть и у шага, и у всего обхода. */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { APIResponse, Browser, BrowserContext } from '@playwright/test'

import { standHosts, standRules } from '../e2e/stand.ts'
import type { TestStack } from '../stack/index.ts'
import { type Address, findAddresses } from './addresses.ts'
import type { Finding } from './browser/api.ts'
import { type Report, readKnown, reportOf, REPORTS, type Seen, updateKnown, writeJson } from './findings.ts'
import { checkRules } from './selfcheck.ts'
import { ofPage, ofRequest } from './steps/finding.ts'
import { closeQuietly, openEither, reasonOf, type Step, STEPS, visit, type WindowKind, WINDOWS } from './visit.ts'
import { limits, until, within } from './wait.ts'
import { type InspectWindow, openWindow } from './window.ts'

/** Страниц разом: дальше упор в один процесс сервера стенда. */
const POOL = 4

export interface PagesOptions<Who = string> {
  /** Стенд проекта; осмотр поднимает его сам. */
  stack: Pick<TestStack, 'host' | 'assertReady' | 'previewEnv'>
  /**
   * Вход в чистое окно: `(context, email) => context.request.get('/api/dev-login?email=' + email)` или cookie. Зовётся на каждое окно: под одним
   * входом они мешали бы друг другу.
   */
  signIn?: (context: BrowserContext, who: Who) => Promise<unknown>
  /**
   * Кем входить. Первым осматриваются все страницы; остальные их только открывают: на странице, которую роль видит, ей не должны отказывать
   * запросы. Нет ролей — портал без входа.
   */
  roles?: Readonly<Record<string, Who>>
  /** Данные, на которых страницы не пусты: по нескольку записей в каждом списке. Зовётся раз, до обхода. */
  seed?: () => Promise<unknown>
  /** Адреса страниц, на которые не ведёт ни одна ссылка: `{ '/orders/[id]': '/orders/42' }`. Функция зовётся после `seed`. */
  params?: Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>)
  /** Страницы, осматривать которые незачем: развилка, которая сразу уводит на другую. */
  ignore?: readonly string[]
  /** Единственная тема портала. Без неё телефон осматривается в светлой, компьютер в тёмной. */
  theme?: 'light' | 'dark'
}

export interface InspectOptions {
  /** Телефон, длинные данные, поиск, клавиатура и телефон лёжа. */
  isQuick?: boolean
  /** Одна страница: `/orders`, `/orders/[id]` или готовый адрес. */
  only?: string | undefined
  /** Записать находки в файл известных. */
  isUpdate?: boolean
  /** Меняют только тесты пакета. */
  steps?: readonly Step[]
  log?: (line: string) => void
}

const isRefusal = (answer: unknown): answer is APIResponse =>
  typeof answer === 'object' && answer !== null && 'ok' in answer && typeof answer.ok === 'function' && !answer.ok()

export async function walk<Who>(
  browser: Browser,
  { stack, signIn, roles = {}, params = {}, ignore = [], theme }: PagesOptions<Who>,
  { isQuick = false, only, isUpdate = false, steps = STEPS, log = () => {} }: InspectOptions = {},
): Promise<Report> {
  const { origin } = new URL(stack.host)
  const { foreign } = standRules(standHosts(stack, [stack.host]), [])
  const [[, main] = [], ...others] = Object.entries(roles)
  const isWhole = only === undefined && !isQuick
  const chosen = steps.filter((step) => !isQuick || step.isQuick)
  const seen: Seen[] = []
  const troubles: string[] = []
  const tried = new Set<string>()
  const file = join(REPORTS, 'pages.json')
  /* Обход, который не начался, не должен оставить вместо отчёта прежний. */
  rmSync(file, { force: true })

  /* One at a time: a project may keep the code of an address in one row, and two sign-ins at once take it from each other. A refusal is an
     answer like any other, and without a look at it the pages would be inspected as a guest. */
  let turn: Promise<unknown> = Promise.resolve()
  async function enter(context: BrowserContext, who: Who): Promise<void> {
    const mine = turn.then(() => signIn?.(context, who))
    turn = mine.catch(() => {})
    const answer: unknown = await mine
    if (isRefusal(answer)) throw new Error(`вход не удался: ${answer.status()} ${answer.url()}`)
  }

  const windowOf = (kind: WindowKind, who: Who | undefined): Promise<InspectWindow> =>
    openWindow(browser, {
      origin,
      foreign,
      ...WINDOWS[kind],
      ...(theme !== undefined && { theme }),
      signIn: who === undefined || signIn === undefined ? undefined : (context) => enter(context, who),
    })
  const open = (kind: WindowKind, asGuest: boolean): Promise<InspectWindow> =>
    windowOf(kind, asGuest ? undefined : main)
  const note = (page: string, step: string, found: readonly Finding[]): void => {
    seen.push(...found.map((finding) => ({ ...finding, page, step, look: 'nuxt-stack inspect' })))
  }

  /* Раз на портал: адрес, которого нет, и сбой чтения сессии. */
  async function inspectOnce(inner: Address | undefined): Promise<void> {
    const window = await windowOf('телефон с часами', main)
    await window.open('/no-such-page-of-inspect')
    const text = (await window.call('lines')).join(' ')
    if (!/[а-яё]{4}/iu.test(text) || /page not found|not found:/iu.test(text)) {
      note('адрес, которого нет', 'раз на портал', [
        ofPage('страница «не найдено» не по-русски', '', text.slice(0, 80)),
      ])
    }
    if (inner !== undefined) {
      window.faults = { session: 'refuse' }
      await window.open(inner.path, { isReady: false })
      /* Сессию перечитывают раз в несколько секунд. */
      for (let tick = 0; tick < 6; tick += 1) {
        await delay(200)
        await until(window.isQuiet, 2_000)
        await window.skip(3_000)
      }
      if (window.path() !== inner.path) {
        const what = `${inner.path} → ${window.path()}`
        note(inner.page, 'раз на портал', [ofPage('сбой чтения сессии выбросил со страницы', '', what)])
      }
    }
    await closeQuietly(window)
  }

  async function openAs(role: string, who: Who, addresses: readonly Address[]): Promise<void> {
    const window = await windowOf('телефон', who)
    for (const { page, path } of addresses) {
      await window.open(path)
      if (window.path() !== path) continue
      const refused = window.complaints.filter(({ rule }) => rule === 'сервер отказал')
      note(
        page,
        `роль ${role}`,
        refused.map(({ text }) => ofRequest('страница роли открыта, а запрос отказан', text, role)),
      )
    }
    await closeQuietly(window)
  }

  /* Signing in belongs to the project and may never end, so opening the windows is under the deadline too. */
  async function scout(): Promise<{ addresses: Address[]; missing: string[] }> {
    const scouts = await Promise.all(Array.from({ length: isWhole ? POOL : 1 }, () => windowOf('компьютер', main)))
    const named = typeof params === 'function' ? params() : params
    const found = await findAddresses(scouts, { params: named, ignore, only })
    await Promise.all(scouts.map(closeQuietly))
    return found
  }

  const started = Date.now()
  const { addresses, missing } = await within(limits.walkMs(0), scout(), 'поиск адресов')
  troubles.push(...missing.map((page) => `${page}: на страницу не ведёт ни одна ссылка — назовите её адрес в params`))
  if (addresses.length === 0) throw new Error(troubles.join('\n'))

  const byLinks = addresses.toSorted((a, b) => Number(a.page.includes('[')) - Number(b.page.includes('[')))
  const checked = await within(
    limits.walkMs(0),
    checkRules(byLinks, async (path) => (await openEither(path, (asGuest) => open('телефон', asGuest))).window),
    'самопроверка',
  )
  log(`Самопроверка: на ${checked.join(' и ')} увидели каждую вставленную поломку`)

  const known = readKnown() ?? {}
  let done = 0
  const report = (isComplete: boolean): Report => {
    const untried = chosen.map(({ name }) => name).filter((name) => !tried.has(name))
    const result = reportOf(seen, known, { by: 'inspect', isComplete, pages: done, failures: troubles, untried })
    writeJson(file, result)
    return result
  }

  const deadline = Date.now() + limits.walkMs(addresses.length)
  const pressed = new Set<string>()
  const insiders = new Set<string>()
  const queue = [...addresses]
  await Promise.all(
    Array.from({ length: POOL }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        const { page } = next
        const began = Date.now()
        const visited = await visit(next, { open, steps: chosen, pressed, deadline })
        seen.push(...visited.seen)
        troubles.push(...visited.failures)
        for (const name of visited.tried) tried.add(name)
        if (visited.isInner) insiders.add(page)
        done += 1
        /* Прерванный обход оставляет то, что успел. */
        const { causes } = report(false)
        const own = causes.filter(({ pages }) => pages.includes(page)).length
        log(`${done} из ${addresses.length} ${page}: ${Math.round((Date.now() - began) / 1000)} с, находок ${own}`)
      }
    }),
  )

  if (isWhole) {
    /* Чужая запись по адресу и должна отказать, поэтому роли смотрят страницы без id. */
    const inner = addresses.filter(({ page }) => !page.includes('[') && insiders.has(page))
    const session = main === undefined ? undefined : inner.find(({ page }) => page !== '/')
    const last: [name: string, work: () => Promise<void>][] = [
      ['раз на портал', () => inspectOnce(session)],
      ...others.map(([role, who]): [string, () => Promise<void>] => [`роль ${role}`, () => openAs(role, who, inner)]),
    ]
    await Promise.all(
      last.map(([name, work]) =>
        within(Math.max(deadline - Date.now(), limits.restMs), work()).catch((error: unknown) =>
          troubles.push(`${name}: ${reasonOf(error)}`),
        ),
      ),
    )
  }
  const isComplete = isWhole && troubles.length === 0
  if (isUpdate) updateKnown(seen, known, { by: 'inspect', isComplete })
  log(`Обход: ${Math.round((Date.now() - started) / 1000)} с`)
  return report(isComplete)
}
