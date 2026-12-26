/* The first screen as the browser sees it: what came over the network before it was ready,
   and how many times in a row the page waited for a response. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/* A project without Playwright uses only the budget from this subpath: see stand.ts. */
// @ts-ignore: only such a project lacks the module
import type * as playwright from '@playwright/test'

import { recordMeasured } from './measured.ts'

export type FirstScreenKind = 'html' | 'js' | 'css' | 'font' | 'other'

export interface FirstScreenFile {
  url: string
  /** `other` is data and images: they do not count toward the weight, but the page waits for them all the same. */
  kind: FirstScreenKind
  /** The response body as it came over the network: compressed, without headers. */
  kb: number
  /** The ordinal number of the wait in which the page received it. */
  step: number
}

export interface FirstScreen {
  /** Kilobytes over the network. */
  html: number
  js: number
  css: number
  font: number
  /** How many times in a row the page waited for a response. */
  steps: number
  files: readonly FirstScreenFile[]
}

export interface FirstScreenPage<Fixtures> {
  /** Address from the test stand root, also the key in the file of accepted numbers. */
  path: string
  /** Playwright selector of what the page is opened for: a login field, a list row. */
  ready: string
  /** Data and login are set up with the project's fixtures, and the login goes into the test's `page` or `context`.
   * Return an address known only here as a string. */
  prepare?: (fixtures: Fixtures, info: playwright.TestInfo) => unknown
}

type Accepted = Pick<FirstScreen, 'js' | 'css' | 'font' | 'steps'>

const KINDS: Partial<Record<string, FirstScreenKind>> = {
  Document: 'html',
  Script: 'js',
  Stylesheet: 'css',
  Font: 'font',
}
/* The measurement repeats byte for byte, the margin is for small edits. A percentage won't do:
   3 % of a heavy page is a whole set of icons. */
const SPREAD_KB = 4
/* A request that the page defers with a timer shorter than this period is still the same wait, three times longer is already the next one,
   and in between it is a matter of luck. */
const QUIET_MS = 100
const READY_TIMEOUT_MS = 20_000

/* Protocol events, only the needed fields. Listed by name because a project without Playwright has no types for them. */
interface Asked {
  requestId: string
  loaderId: string
  type?: string
  initiator: { type: string; requestId?: string }
  request: { url: string; headers: Record<string, string> }
}
interface Paused {
  requestId: string
  networkId?: string
  frameId: string
  resourceType: string
  request: { url: string }
}
interface Finished {
  requestId: string
  encodedBodyLength?: number
}

/* Whether the page itself waits for this. A worker is not the page (`loaderId` is empty), and the browser
   does not tell it when the worker's responses end. `prefetch` is fetching in advance: the page will request
   a file the screen needs once more. favicon is needed by a browser with a window. */
function isAwaited({ loaderId, type, initiator, request }: Asked): boolean {
  if (initiator.type === 'preflight') return true
  const isFavicon = type === 'Other' && initiator.type === 'other'
  const isPrefetch = request.headers['Sec-Purpose'] === 'prefetch'
  return loaderId !== '' && !isFavicon && !isPrefetch
}

/* Runs in the page before its code. What the screen can do without is deferred until idle: Nuxt defers
   pages behind links, the error tracker defers itself. Nobody waits for a response to `keepalive`
   and beacon: that is how reports are sent. During measurement neither happens. */
function dropLater(): void {
  const { fetch: send } = window
  Object.assign(window, {
    requestIdleCallback: () => 0,
    /* Code also gets `fetch` from an empty frame that no longer exists: without the caller's `this` the request would not go out. */
    fetch(this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      const isDetached = init?.keepalive ?? (input as Request).keepalive
      return isDetached ? new Promise(() => {}) : Reflect.apply(send, this, [input, init])
    },
  })
  navigator.sendBeacon = () => true
}

/* Runs in the page and answers once the page has gone quiet: short timers have passed, then a frame
   (layout requests fonts, observers request list rows) and all tasks. While a style is in flight
   there are no frames, so the wait has a deadline. */
async function settled(ms: number): Promise<boolean> {
  const idle = (delay: number) => scheduler.postTask(() => true, { priority: 'background', delay })
  await idle(ms)
  await Promise.race([new Promise(requestAnimationFrame), idle(ms * 4)])
  return idle(0)
}

/**
 * Opens the address with the cache disabled and counts everything that came over the network before
 * `ready` appeared, together with what the screen itself requested: icons and a font.
 * Chromium only: other engines have no DevTools protocol.
 *
 * The page receives responses in waves: everything it has requested is sent in one go, and the next wave
 * goes when the responses have arrived and the page has gone quiet. The number of waves is the number of
 * consecutive waits: time does not enter into it, and a busy machine does not change it.
 */
export async function measureFirstScreen(page: playwright.Page, address: string, ready: string): Promise<FirstScreen> {
  const cdp = await page.context().newCDPSession(page)
  const { frameTree } = await cdp.send('Page.getFrameTree')
  const files: FirstScreenFile[] = []
  const awaited = new Set<string>()
  /* Requests for which the browser first asks permission (OPTIONS): it will not pause them until that is answered. */
  const afterPreflight = new Set<string>()
  /* Paused until the next wave. */
  const held = new Map<string, { requestId: string; url: string; kind: FirstScreenKind }>()
  const sent = new Map<string, FirstScreenFile>()
  /* URLs: requested by the page but not yet paused by us, or sent but not yet answered. */
  const pending = new Map<string, string>()
  let navigation: string | undefined
  let events = 0
  let steps = 0

  const sendHeld = () => {
    if ([...held.keys()].some((id) => awaited.has(id))) steps += 1
    for (const [id, { requestId, url, kind }] of held) {
      /* A rejection means the request is gone: the page cancelled it or navigated away. */
      void cdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
      if (!awaited.has(id)) continue
      const file = { url, kind, kb: 0, step: steps }
      files.push(file)
      sent.set(id, file)
      pending.set(id, url)
    }
    held.clear()
  }

  cdp.on('Network.requestWillBeSent', (asked: Asked) => {
    const { requestId, initiator, request } = asked
    events += 1
    if (!isAwaited(asked)) return
    awaited.add(requestId)
    if (!held.has(requestId) && !afterPreflight.has(requestId)) pending.set(requestId, request.url)
    if (initiator.requestId === undefined) return
    afterPreflight.add(initiator.requestId)
    pending.delete(initiator.requestId)
  })
  cdp.on('Fetch.requestPaused', (paused: Paused) => {
    const { requestId, networkId = requestId, resourceType, request } = paused
    events += 1
    const isNavigation = resourceType === 'Document' && paused.frameId === frameTree.frame.id
    if (isNavigation) held.clear()
    pending.delete(networkId)
    held.set(networkId, { requestId, url: request.url, kind: KINDS[resourceType] ?? 'other' })
    /* Until the new page arrives, the browser will not ask the previous one about anything. */
    if (isNavigation) {
      navigation = networkId
      sendHeld()
    }
  })
  cdp.on('Network.responseReceived', ({ requestId, type }: { requestId: string; type: string }) => {
    /* An event stream never ends, and the browser keeps downloading audio for as long as it is being played. */
    if (type === 'EventSource' || type === 'Media') pending.delete(requestId)
    if (requestId !== navigation) return
    /* The previous page is gone, and its requests will get no responses. */
    held.clear()
    for (const id of pending.keys()) if (id !== navigation) pending.delete(id)
  })
  cdp.on('Network.loadingFinished', ({ requestId, encodedBodyLength = 0 }: Finished) => {
    events += 1
    pending.delete(requestId)
    const file = sent.get(requestId)
    if (file) file.kb = encodedBodyLength / 1024
  })
  cdp.on('Network.loadingFailed', ({ requestId }: { requestId: string }) => {
    events += 1
    /* The page does not wait for a cancelled request, even if the pause is still on its way. */
    awaited.delete(requestId)
    pending.delete(requestId)
  })
  await Promise.all([
    cdp.send('Network.enable'),
    /* Intercepting foreign URLs in `standTest` already disables the cache: the numbers with and without the
       interception must be the same. With the cache the browser also pauses a font twice, and one wait would
       become two. */
    cdp.send('Network.setCacheDisabled', { cacheDisabled: true }),
    cdp.send('Fetch.enable'),
  ])
  await page.addInitScript(dropLater)
  /* A socket opens and stays silent: what a neighbouring test has just written would come through it, and the page would ask for more. */
  await page.routeWebSocket(/./u, () => {})

  const deadline = performance.now() + READY_TIMEOUT_MS
  await page.goto(address, { waitUntil: 'commit' })
  const waitForQuiet = async () => {
    let seen: number
    do {
      if (performance.now() > deadline) {
        const reason = pending.size > 0 ? `не кончился ответ ${[...pending.values()].join(', ')}` : `нет «${ready}»`
        const seconds = String(READY_TIMEOUT_MS / 1000)
        throw new Error(`${page.url()}: экран не готов за ${seconds} с — ${reason}\n${describeFirstScreen({ files })}`)
      }
      seen = events
      await page.waitForFunction(settled, QUIET_MS)
    } while (pending.size > 0 || seen !== events)
  }
  const screen = page.locator(ready).first()
  for (let isShown = false; !isShown;) {
    await waitForQuiet()
    isShown = await screen.isVisible()
    sendHeld()
  }
  await waitForQuiet()
  await cdp.detach()

  const sum = (kind: FirstScreenKind) =>
    files.filter((file) => file.kind === kind).reduce((total, { kb }) => total + kb, 0)
  return { html: sum('html'), js: sum('js'), css: sum('css'), font: sum('font'), steps, files }
}

/** The waits in order and the heaviest files: this is where to look for the cause. */
export function describeFirstScreen({ files }: Pick<FirstScreen, 'files'>): string {
  const pathOf = ({ url }: FirstScreenFile) => new URL(url).pathname
  const steps = [...Map.groupBy(files, ({ step }) => step)].map(([step, group]) => {
    /* Data first: it is what is most often waited for. */
    const names = group.toSorted((left, right) => Number(right.kind === 'other') - Number(left.kind === 'other'))
    const rest = names.length > 4 ? ` и ещё ${String(names.length - 4)}` : ''
    return `  ${String(step)}. ${names.slice(0, 4).map(pathOf).join(', ')}${rest}`
  })
  const heavy = files
    .toSorted((left, right) => right.kb - left.kb)
    .slice(0, 8)
    .map((file) => `  ${file.kb.toFixed(1).padStart(6)} КБ  ${pathOf(file)}`)
  return ['Ждёт подряд:', ...steps, 'Самое тяжёлое:', ...heavy].join('\n')
}

/* Lighter is a mismatch too: otherwise a lost preload looks like a success, and the next change eats up the margin. */
function differences(got: Accepted, accepted: Accepted): string[] {
  const weights = (['js', 'css', 'font'] as const).flatMap((kind) => {
    const delta = got[kind] - accepted[kind]
    if (Math.abs(delta) <= SPREAD_KB) return []
    const sign = delta > 0 ? '+' : ''
    return [`${kind}: ${sign}${delta.toFixed(1)} КБ, пришло ${got[kind].toFixed(1)}, принято ${String(accepted[kind])}`]
  })
  if (got.steps === accepted.steps) return weights
  return [...weights, `ждёт подряд ${String(got.steps)}, принято ${String(accepted.steps)}`]
}

/**
 * One test per page: the first screen weight and the number of sequential waits must match those accepted in
 * `file` (path from the project root). New numbers are accepted with `ACCEPT_FIRST_SCREEN=1`; the failed test
 * prints the full command.
 */
export function firstScreenTest<
  TestArgs extends playwright.PlaywrightTestArgs & playwright.PlaywrightTestOptions,
  WorkerArgs extends playwright.PlaywrightWorkerArgs & playwright.PlaywrightWorkerOptions,
>(
  test: playwright.TestType<TestArgs, WorkerArgs>,
  file: string,
  pages: readonly FirstScreenPage<TestArgs & WorkerArgs>[],
): void {
  test.describe('первый экран', () => {
    test.skip(
      ({ browserName }: { browserName: string }) => browserName !== 'chromium',
      'считает по протоколу DevTools, а он есть только у Chromium',
    )
    for (const { path, ready, prepare } of pages) {
      test.describe(() => {
        let address = path
        if (prepare) {
          const hook = async (fixtures: TestArgs & WorkerArgs, info: playwright.TestInfo) => {
            const prepared = await prepare(fixtures, info)
            address = typeof prepared === 'string' ? prepared : path
          }
          /* Playwright learns which fixtures are needed from the function's source text. */
          hook.toString = () => prepare.toString()
          test.beforeEach(hook)
        }
        test(path, async ({ context }: { context: playwright.BrowserContext }, info: playwright.TestInfo) => {
          /* The tab used to log in wakes its neighbors: the login notice would reload the one being measured. */
          await Promise.all(context.pages().map((page: playwright.Page) => page.close()))
          const screen = await measureFirstScreen(await context.newPage(), address, ready)
          const round = (kb: number) => Math.round(kb * 10) / 10
          const got = { js: round(screen.js), css: round(screen.css), font: round(screen.font), steps: screen.steps }
          recordMeasured(path, got)
          const all: Partial<Record<string, Accepted>> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
          const accepted = all[path]
          if (process.env.ACCEPT_FIRST_SCREEN === '1') {
            writeFileSync(file, `${JSON.stringify({ ...all, [path]: got }, null, 2)}\n`)
            console.log(`${path}: принято ${JSON.stringify(got)}, прежде ${JSON.stringify(accepted) ?? 'не было'}`)
            return
          }
          const problems = accepted ? differences(got, accepted) : [`нет в ${file}, пришло ${JSON.stringify(got)}`]
          if (problems.length === 0) return
          const spec = relative('', join(info.config.rootDir, info.titlePath[0] ?? ''))
          throw new Error(
            [
              `Первый экран ${path}`,
              ...problems,
              describeFirstScreen(screen),
              `Если так и задумано, примите: env ACCEPT_FIRST_SCREEN=1 bun --bun playwright test ${spec}`,
            ].join('\n'),
          )
        })
      })
    }
  })
}
