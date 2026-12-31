/* PORTAL WALK: addresses, self-test, every page, roles. Ends by itself: both a step and the whole walk have a deadline. */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { APIResponse, Browser, BrowserContext } from '@playwright/test'

import { standHosts, standRules } from '../e2e/stand.ts'
import type { TestStack } from '../stack/index.ts'
import { type Address, findAddresses } from './addresses.ts'
import type { Finding } from './browser/api.ts'
import { type Report, readKnown, reportOf, REPORTS, type Seen, updateKnown, writeJson } from './findings.ts'
import { openProof } from './live/proof.ts'
import { photographer, type Photograph } from './pictures.ts'
import { checkRules } from './selfcheck.ts'
import { ofPage, ofRequest } from './steps/finding.ts'
import { closeQuietly, openEither, reasonOf, type Step, STEPS, visit, type WindowKind, WINDOWS } from './visit.ts'
import { limits, until, within } from './wait.ts'
import { type InspectWindow, isAt, openWindow, type Session, sessionOf } from './window.ts'

/** Pages in parallel: beyond this the single process of the stand's server is the bottleneck. */
const POOL = 4

export interface PagesOptions<Who = string> {
  /** The project's stand; the inspection starts it itself. */
  stack: Pick<TestStack, 'host' | 'assertReady' | 'previewEnv'>
  /**
   * Sign-in into a clean context: `(context, email) => context.request.get('/api/dev-login?email=' + email)`
   * or a cookie. Called once for each role; the windows of the role share the cookies and `localStorage` it left.
   */
  signIn?: (context: BrowserContext, who: Who) => Promise<unknown>
  /**
   * Who to sign in as. The first one gets all pages inspected; the others only open them: on a page a role can see, its requests
   * must not be refused. No roles means a portal without sign-in.
   */
  roles?: Readonly<Record<string, Who>>
  /** Data that keeps pages from being empty: several records in every list. Called once, before the walk. */
  seed?: () => Promise<unknown>
  /** Addresses of pages that no link leads to: `{ '/orders/[id]': '/orders/42' }`. A function is called after `seed`. */
  params?: Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>)
  /** Pages not worth inspecting: a fork that immediately redirects to another one. */
  ignore?: readonly string[]
  /** The portal's only theme. Without it the phone is inspected in light, the desktop in dark. */
  theme?: 'light' | 'dark'
}

export interface InspectOptions {
  /** Phone, long data, search, keyboard and phone in landscape. */
  isQuick?: boolean
  /** A single page: `/orders`, `/orders/[id]` or a ready address. */
  only?: string | undefined
  /** Write the findings to the file of known ones. */
  isUpdate?: boolean
  /** Changed only by the package's tests. */
  steps?: readonly Step[]
  log?: (line: string) => void
}

const isRefusal = (answer: unknown): answer is APIResponse =>
  typeof answer === 'object' && answer !== null && 'ok' in answer && typeof answer.ok === 'function' && !answer.ok()

/**
 * One sign-in per role: each one tells the server of a new device, and the open pages read their sessions again. One at a time: a
 * project may keep the code of an address in one row, and two sign-ins at once take it from each other. A refusal is an answer like any
 * other, and without a look at it the pages would be inspected as a guest.
 */
export function sessionsBy<Who>(
  browser: Browser,
  origin: string,
  signIn: PagesOptions<Who>['signIn'],
): (who: Who) => Promise<Session> {
  const sessions = new Map<Who, Promise<Session>>()
  let turn: Promise<unknown> = Promise.resolve()
  return (who) => {
    let session = sessions.get(who)
    if (session === undefined) {
      session = turn.then(() =>
        sessionOf(browser, origin, async (context) => {
          const answer: unknown = await signIn!(context, who)
          if (isRefusal(answer)) throw new Error(`вход не удался: ${answer.status()} ${answer.url()}`)
        }),
      )
      turn = session.catch(() => {})
      sessions.set(who, session)
    }
    return session
  }
}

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
  const notes: string[] = []
  const tried = new Set<string>()
  const file = join(REPORTS, 'pages.json')
  const pictures = join(REPORTS, 'pictures', 'pages')
  /* A walk that never started must not leave the previous report and pictures in place of its own. */
  rmSync(file, { force: true })
  rmSync(pictures, { recursive: true, force: true })
  const known = readKnown() ?? {}

  const sessionFor = sessionsBy(browser, origin, signIn)

  const windowOf = async (
    kind: WindowKind,
    who: Who | undefined,
    { photograph, isLive = false }: { photograph?: Photograph; isLive?: boolean } = {},
  ): Promise<InspectWindow> =>
    openWindow(browser, {
      origin,
      foreign,
      ...WINDOWS[kind],
      ...(theme !== undefined && { theme }),
      ...(who !== undefined && signIn !== undefined && { session: await sessionFor(who) }),
      photograph,
      isLive,
    })
  const photograph = photographer(pictures, known)
  const open = (kind: WindowKind, asGuest: boolean): Promise<InspectWindow> =>
    windowOf(kind, asGuest ? undefined : main, { photograph })
  const note = (page: string, step: string, found: readonly Finding[]): void => {
    seen.push(...found.map((finding) => ({ ...finding, page, step, look: 'nuxt-stack inspect' })))
  }

  /* Once per portal: a nonexistent address and a session read failure. */
  async function inspectOnce(inner: Address | undefined): Promise<void> {
    const window = await windowOf('телефон с часами', main)
    await window.open('/no-such-page-of-inspect')
    const text = (await window.call('lines')).join(' ')
    /* Nuxt's own page names the address; in a portal with languages English is no fault by itself. */
    const isNuxts = /page not found: |not found: \//iu.test(text)
    const isForeign = !/[а-яё]{4}/iu.test(text) || /page not found|not found:/iu.test(text)
    if ((await window.call('language')) !== undefined ? isNuxts : isForeign) {
      note('адрес, которого нет', 'раз на портал', [
        ofPage('страница «не найдено» не по-русски', '', text.slice(0, 80)),
      ])
    }
    if (inner !== undefined) {
      window.faults = { session: 'refuse' }
      await window.open(inner.path, { isReady: false })
      /* The session is re-read every few seconds. */
      for (let tick = 0; tick < 6; tick += 1) {
        await delay(200)
        await until(window.isQuiet, 2_000)
        await window.skip(3_000)
      }
      if (!isAt(window, inner.path)) {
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
      if (!isAt(window, path)) continue
      const refused = window.complaints.filter(({ rule }) => rule === 'сервер отказал')
      note(
        page,
        `роль ${role}`,
        refused.map(({ text }) => ofRequest('страница роли открыта, а запрос отказан', text, role)),
      )
    }
    await closeQuietly(window)
  }

  /* After everything else: a change made here would read the open pages again. */
  async function proveLive(addresses: readonly Address[], deadline: number): Promise<void> {
    const limit = Math.max(deadline - Date.now(), limits.restMs)
    const proof = await within(limit, openProof(stack), 'живые данные')
    if (proof === undefined) return
    const began = Date.now()
    const own = addresses.filter(({ page }) => !page.includes('['))
    const visitors: [role: string, who: Who | undefined, addresses: readonly Address[]][] = [
      ['', main, addresses],
      ...(isWhole ? others.map(([role, who]): [string, Who, readonly Address[]] => [role, who, own]) : []),
    ]
    async function prove(live: NonNullable<typeof proof>): Promise<void> {
      for (const [role, who, theirs] of visitors) {
        const { length } = live.report.seen
        await live.walk({
          role,
          addresses: theirs,
          open: () => windowOf('компьютер', who, { isLive: true }),
          pool: POOL,
          deadline,
        })
        for (const { page, finding } of live.report.seen.slice(length)) {
          const look = `nuxt-stack inspect --only '${page}'`
          seen.push({ ...finding, page, step: role === '' ? 'живые данные' : `живые данные, роль ${role}`, look })
        }
      }
    }
    /* The deadline is inside: the process ends right after the walk, and a change standing then is put back first. */
    try {
      await within(limit, prove(proof), 'живые данные')
    } finally {
      troubles.push(...proof.report.troubles)
      notes.push(...proof.report.notes)
      await within(limits.closeMs, proof.close())
      log(`Живые данные: ${Math.round((Date.now() - began) / 1000)} с`)
    }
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
  /* The plants of the self-test are not findings: no pictures of them. */
  const plain = (asGuest: boolean): Promise<InspectWindow> => windowOf('телефон', asGuest ? undefined : main)
  const checked = await within(
    limits.walkMs(0),
    checkRules(byLinks, async (path) => (await openEither(path, plain)).window),
    'самопроверка',
  )
  log(`Самопроверка: на ${checked.join(' и ')} увидели каждую вставленную поломку`)

  let done = 0
  const report = (isComplete: boolean): Report => {
    const untried = chosen.map(({ name }) => name).filter((name) => !tried.has(name))
    const run = { isComplete, pages: done, failures: troubles, untried, ...(notes.length > 0 && { notes }) }
    const result = reportOf(seen, known, { by: 'inspect', ...run })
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
        /* An interrupted crawl keeps what it has managed to do. */
        const { causes } = report(false)
        const own = causes.filter(({ pages }) => pages.includes(page)).length
        log(`${done} из ${addresses.length} ${page}: ${Math.round((Date.now() - began) / 1000)} с, находок ${own}`)
      }
    }),
  )

  if (isWhole) {
    /* Someone else's record opened by its address is supposed to be refused, so the roles look at pages without an id. */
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
  if (!isQuick) {
    const inner = addresses.filter(({ page }) => insiders.has(page))
    await proveLive(inner, deadline).catch((error: unknown) => troubles.push(reasonOf(error)))
  }
  const isComplete = isWhole && troubles.length === 0
  if (isUpdate) updateKnown(seen, known, { by: 'inspect', isComplete })
  log(`Обход: ${Math.round((Date.now() - started) / 1000)} с`)
  return report(isComplete)
}
