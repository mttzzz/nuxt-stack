/* A Playwright browser that does not go outside the test stand, and a test that fails on what a page must not do. */

/* A project without Playwright uses only the budget from this subpath and does not have the module: the types
   are then `any`, so callback parameters are named explicitly, otherwise its type check would fail here on an
   implicit `any`. */
// @ts-ignore: only such a project lacks the module
import type * as playwright from '@playwright/test'

import { publicBaseUrl, storageConfigFromEnv } from '../../storage/credentials.ts'
import {
  finishTest,
  isMeasured,
  measureBeforeClose,
  type StandContext,
  startTest,
  summarizeAtExit,
} from '../inspect/e2e.ts'
import { argvOf } from '../stack/processes.ts'

export interface StandOptions {
  /**
   * The project's test stand (`defineTestStack`): before the tests it is checked to be ready, and the address
   * of the storage that the browser calls directly is taken from its server's environment.
   */
  stack?: { previewEnv: () => Record<string, string>; assertReady?: () => Promise<void> }
  /** Foreign hosts the browser is allowed to reach: `api.example.com`, `centrifugo:8000`, `https://cdn.example.com`. */
  allow?: readonly string[]
}

export interface StandFixtures {
  /** What the test itself triggers and must not fail it: part of a message or a pattern. Each test has its own list. */
  expectedErrors: (string | RegExp)[]
}

interface Rules {
  /** Whether the host from an address is our own. */
  own: RegExp
  /** Addresses that are intercepted: foreign only. The browser sends our own itself: interception raced with leaving the page. */
  foreign: RegExp
  /** The project's Chromium args plus a ban on resolving foreign names: it catches sockets and service workers that bypass interception. */
  args: string[]
}

/* Loopback is the stand. */
const LOOPBACK = ['localhost', '[^/?#:]+\\.localhost', '127(?:\\.\\d{1,3}){3}', '0\\.0\\.0\\.0', '\\[::1\\]']
const RESOLVER_RULES = '--host-resolver-rules='
/* The browser itself logs a failed load or socket, on any 4xx or 5xx too: a test checks how the page handles it. */
const REFUSAL = /^(?:Failed to load resource:|WebSocket connection to '(?<socket>[^']+)' failed:)/u

/* What accumulates during a test. A Playwright worker is a separate process, and each has its own list. */
const problems: string[] = []

export function standRules(hosts: readonly string[], args: readonly string[]): Rules {
  /* Of a repeated switch Chromium uses the last one, so the project's rules and ours go in a single value. */
  const theirs = args.findLast((arg) => arg.startsWith(RESOLVER_RULES))?.slice(RESOLVER_RULES.length) ?? ''
  const mapped = theirs.split(',').flatMap((rule) => {
    const { from, to } = /^\s*map\s+(?<from>\S+)\s+(?<to>\S+)/iu.exec(rule)?.groups ?? {}
    return from === undefined || to === undefined
      ? []
      : [{ from: from.replace(/:\d+$/u, ''), to: to.replace(/:\d+$/u, '') }]
  })
  /* A name that the project pointed at loopback is the stand too. */
  const aliases = mapped
    .filter(({ to }) => new RegExp(`^(?:${LOOPBACK.join('|')}|::1)$`, 'iu').test(to))
    .map(({ from }) => from.split('*').map(RegExp.escape).join('[^/?#:]*'))
  const alternatives = [...LOOPBACK, ...hosts.map(RegExp.escape), ...aliases].join('|')
  const excluded = ['localhost', '*.localhost', '127.0.0.1', '::1', ...hosts].filter(
    (host) => !mapped.some(({ from }) => from === host),
  )
  const rules = [theirs, 'MAP * ~NOTFOUND', ...excluded.map((host) => `EXCLUDE ${host.replaceAll(/^\[|\]$/gu, '')}`)]
  return {
    own: new RegExp(`^(?:${alternatives})$`, 'iu'),
    foreign: new RegExp(`^https?://(?!(?:${alternatives})(?::\\d+)?(?:[/?#]|$))`, 'iu'),
    args: [
      ...args.filter((arg) => !arg.startsWith(RESOLVER_RULES)),
      `${RESOLVER_RULES}${rules.filter(Boolean).join(' , ')}`,
    ],
  }
}

/** Stand hosts beyond loopback: its server's storage and the listed `addresses`, each an address or a host with a port. */
export function standHosts(stack: StandOptions['stack'], addresses: readonly string[]): string[] {
  const env = stack?.previewEnv() ?? {}
  const hasStorage = env.NUXT_DO_SPACES_URL && env.NUXT_DO_SPACES_BUCKET
  return [...addresses, ...(hasStorage ? [publicBaseUrl(storageConfigFromEnv(env))] : [])].map(
    (entry) => new URL(entry.includes('://') ? entry : `http://${entry}`).hostname,
  )
}

async function guard(context: playwright.BrowserContext, { own, foreign }: Rules, stand: StandContext): Promise<void> {
  const complain = (problem: string): void => {
    if (!isMeasured(context)) problems.push(problem)
  }
  context.on('weberror', (webError: playwright.WebError) => {
    complain(`ошибка на странице ${webError.page()?.url() ?? ''}: ${webError.error().message}`)
  })
  context.on('console', (message: playwright.ConsoleMessage) => {
    if (message.type() !== 'error') return
    /* The browser's own messages have no arguments, the page's `console.error` has them, whatever words it uses. */
    const refusal = message.args().length === 0 ? REFUSAL.exec(message.text()) : null
    /* A foreign resource is caught by interception, but a foreign socket from a WebKit worker is visible only here. */
    const socket = refusal?.groups?.socket
    if (refusal && (socket === undefined || own.test(new URL(socket).hostname))) return
    complain(`console.error на ${message.page()?.url() ?? ''}: ${message.text()}`)
  })
  /* Interception misses sockets, and `routeWebSocket` would replace our own too: we only notice them, a foreign name won't resolve. */
  context.on('page', (page: playwright.Page) => {
    page.on('websocket', (socket: playwright.WebSocket) => {
      if (!own.test(new URL(socket.url()).hostname)) complain(`чужой websocket: ${socket.url()}`)
    })
  })
  await context.route(foreign, async (route: playwright.Route) => {
    complain(`чужой запрос: ${route.request().method()} ${route.request().url()}`)
    await route.abort()
  })
  /* After the stand's own route: from here on a route is the test's answer. */
  measureBeforeClose(context, stand)
}

/* All contexts: the `page` fixtures, `browser.newContext()` and `browser.newPage()` go through `newContext`. */
function guardBrowser(browser: playwright.Browser, rules: Rules): void {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options?: playwright.BrowserContextOptions) => {
    const context = await newContext(options)
    await guard(context, rules, { newContext, options: options ?? {}, foreign: rules.foreign })
    return context
  }
}

/* Without the stand not a single test will pass, yet each would wait out its own timeout. A worker has no way to stop the run
   except the same Ctrl+C. The signal is sent on worker exit: by then Playwright has already reported the failure and has not
   started the next worker yet. With the `--ui` window and the editor, the signal would close Playwright itself. */
export function stopRunOnExit(): void {
  process.once('exit', () => {
    const runner = argvOf(process.ppid)
    if (runner.includes('test') && !runner.some((arg) => arg.startsWith('--ui'))) process.kill(process.ppid, 'SIGINT')
  })
}

function report(found: readonly string[]): void {
  if (found.length === 0) return
  const list = found.map((problem) => `- ${problem}`).join('\n')
  throw new Error(`Страница сделала то, чего не должна:\n${list}\nЧто вызывает сам тест, он называет в expectedErrors`)
}

/**
 * The project's `test` in which the browser does not go outside: a foreign request is aborted and the test fails on it, just as on
 * an uncaught page error and on `console.error`. `base` is `test` from `@playwright/test` or `@nuxt/test-utils/playwright`.
 */
export function standTest<
  TestArgs extends playwright.PlaywrightTestArgs & playwright.PlaywrightTestOptions,
  WorkerArgs extends playwright.PlaywrightWorkerArgs & playwright.PlaywrightWorkerOptions,
>(
  base: playwright.TestType<TestArgs, WorkerArgs>,
  options: StandOptions = {},
): playwright.TestType<TestArgs & Added, WorkerArgs> {
  summarizeAtExit()
  return base.extend<Added>(standFixtures(options))
}

type Added = StandFixtures & { standGuard: void }

/* `object`, not the fixture type: the project needn't know its name, and `base.extend` with project parameters would reject it in types. */
function readyStand(stack: StandOptions['stack']): object {
  return {
    standReady: [
      async ({}, use: () => Promise<void>, { workerIndex, config }: playwright.WorkerInfo) => {
        /* Before the tests, not midway: for a worker replacing a crashed one, a neighbor's brief hiccup is no reason to stop the run. */
        if (workerIndex < config.workers) {
          try {
            await stack?.assertReady?.()
          } catch (error) {
            stopRunOnExit()
            throw error
          }
        }
        await use()
      },
      /* No timeout: bringing up the stand does not fit into the test timeout. */
      { scope: 'worker', auto: true, timeout: 0 },
    ],
  }
}

function standFixtures({
  stack,
  allow = [],
}: StandOptions): playwright.Fixtures<
  Added,
  object,
  playwright.PlaywrightTestArgs & playwright.PlaywrightTestOptions,
  playwright.PlaywrightWorkerArgs & playwright.PlaywrightWorkerOptions
> {
  return {
    ...readyStand(stack),
    playwright: [
      async (
        { playwright: library, launchOptions }: playwright.PlaywrightWorkerArgs & playwright.PlaywrightWorkerOptions,
        use: (value: playwright.PlaywrightWorkerArgs['playwright']) => Promise<void>,
        { project }: playwright.WorkerInfo,
      ) => {
        const { baseURL } = project.use
        const hosts = standHosts(stack, baseURL === undefined ? allow : [...allow, baseURL])
        for (const type of [library.chromium, library.firefox, library.webkit]) {
          const launch = type.launch.bind(type)
          type.launch = async (options?: playwright.LaunchOptions) => {
            /* The caller's own `chromium.launch()` arguments take precedence over `launchOptions` from the config, same as without us. */
            const isChromium = type === library.chromium
            const rules = standRules(hosts, isChromium ? (options?.args ?? launchOptions.args ?? []) : [])
            const browser = await launch(isChromium ? { ...options, args: rules.args } : options)
            guardBrowser(browser, rules)
            return browser
          }
        }
        await use(library)
        /* Whatever arrived after the worker's last test, from `afterAll`, would otherwise be lost. */
        report(problems.splice(0))
      },
      { scope: 'worker' },
    ],
    expectedErrors: async ({}, use: (value: StandFixtures['expectedErrors']) => Promise<void>) => {
      await use([])
    },
    standGuard: [
      async ({ expectedErrors }: StandFixtures, use: () => Promise<void>, info: playwright.TestInfo) => {
        startTest(info)
        await use()
        const found = await finishTest(info)
        const unexpected = problems
          .splice(0)
          .filter(
            (problem) =>
              !expectedErrors.some((expected) =>
                typeof expected === 'string' ? problem.includes(expected) : expected.test(problem),
              ),
          )
        report(unexpected)
        if (found !== undefined) throw new Error(found)
      },
      { auto: true },
    ],
  }
}
