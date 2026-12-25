/* Браузер Playwright, который не выходит за пределы стенда, и тест, падающий на то, чего страница не должна делать. */

/* Проект без Playwright берёт из этого подпутя только бюджет, и модуля у него нет: типы тогда `any`, поэтому параметры колбэков
   названы явно — иначе его проверка типов упала бы здесь на неявном `any`. */
// @ts-ignore: модуля нет только у такого проекта
import type * as playwright from '@playwright/test'

import { publicBaseUrl, storageConfigFromEnv } from '../../storage/credentials.ts'
import { finishTest, isMeasured, measureBeforeClose, startTest, summarizeAtExit } from '../inspect/e2e.ts'
import { argvOf } from '../stack/processes.ts'

export interface StandOptions {
  /**
   * Стенд проекта (`defineTestStack`): перед тестами проверяется, что он готов, а из окружения его сервера берётся адрес хранилища, куда
   * браузер ходит напрямую.
   */
  stack?: { previewEnv: () => Record<string, string>; assertReady?: () => Promise<void> }
  /** Чужие хосты, куда браузеру можно: `api.example.com`, `centrifugo:8000`, `https://cdn.example.com`. */
  allow?: readonly string[]
}

export interface StandFixtures {
  /** Что вызывает сам тест и что не должно его ронять: часть сообщения или шаблон. Список свой у каждого теста. */
  expectedErrors: (string | RegExp)[]
}

interface Rules {
  /** Свой ли хост из адреса. */
  own: RegExp
  /** Адреса, которые перехватываются: только чужие. Свои браузер шлёт сам — перехват гонялся с уходом со страницы. */
  foreign: RegExp
  /** Аргументы Chromium проекта с запретом разрешать чужие имена: им пойманы сокеты и сервис-воркеры мимо перехвата. */
  args: string[]
}

/* Loopback — это стенд. */
const LOOPBACK = ['localhost', '[^/?#:]+\\.localhost', '127(?:\\.\\d{1,3}){3}', '0\\.0\\.0\\.0', '\\[::1\\]']
const RESOLVER_RULES = '--host-resolver-rules='
/* Отказ в загрузке или сокете браузер пишет в консоль сам, на любой 4xx и 5xx тоже: что с ним делает страница, проверяет тест. */
const REFUSAL = /^(?:Failed to load resource:|WebSocket connection to '(?<socket>[^']+)' failed:)/u

/* Что копится за тестом. Воркер Playwright — свой процесс, и список у каждого свой. */
const problems: string[] = []

export function standRules(hosts: readonly string[], args: readonly string[]): Rules {
  /* Из повторённого переключателя Chromium берёт последний, поэтому правила проекта и наши — одним значением. */
  const theirs = args.findLast((arg) => arg.startsWith(RESOLVER_RULES))?.slice(RESOLVER_RULES.length) ?? ''
  const mapped = theirs.split(',').flatMap((rule) => {
    const { from, to } = /^\s*map\s+(?<from>\S+)\s+(?<to>\S+)/iu.exec(rule)?.groups ?? {}
    return from === undefined || to === undefined
      ? []
      : [{ from: from.replace(/:\d+$/u, ''), to: to.replace(/:\d+$/u, '') }]
  })
  /* Имя, которое проект направил на loopback, — тоже стенд. */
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

/** Хосты стенда сверх loopback: хранилище его сервера и названные `addresses` — адресом или хостом с портом. */
export function standHosts(stack: StandOptions['stack'], addresses: readonly string[]): string[] {
  const env = stack?.previewEnv() ?? {}
  const hasStorage = env.NUXT_DO_SPACES_URL && env.NUXT_DO_SPACES_BUCKET
  return [...addresses, ...(hasStorage ? [publicBaseUrl(storageConfigFromEnv(env))] : [])].map(
    (entry) => new URL(entry.includes('://') ? entry : `http://${entry}`).hostname,
  )
}

async function guard(context: playwright.BrowserContext, { own, foreign }: Rules): Promise<void> {
  measureBeforeClose(context)
  const complain = (problem: string): void => {
    if (!isMeasured(context)) problems.push(problem)
  }
  context.on('weberror', (webError: playwright.WebError) => {
    complain(`ошибка на странице ${webError.page()?.url() ?? ''}: ${webError.error().message}`)
  })
  context.on('console', (message: playwright.ConsoleMessage) => {
    if (message.type() !== 'error') return
    /* У сообщений самого браузера нет аргументов, у `console.error` страницы есть, какими бы словами он ни говорил. */
    const refusal = message.args().length === 0 ? REFUSAL.exec(message.text()) : null
    /* Чужой ресурс пойман перехватом, а чужой сокет из воркера WebKit виден только здесь. */
    const socket = refusal?.groups?.socket
    if (refusal && (socket === undefined || own.test(new URL(socket).hostname))) return
    complain(`console.error на ${message.page()?.url() ?? ''}: ${message.text()}`)
  })
  /* Сокеты перехват не видит, а `routeWebSocket` подменил бы и свои: их только замечаем, чужое имя не разрешится. */
  context.on('page', (page: playwright.Page) => {
    page.on('websocket', (socket: playwright.WebSocket) => {
      if (!own.test(new URL(socket.url()).hostname)) complain(`чужой websocket: ${socket.url()}`)
    })
  })
  await context.route(foreign, async (route: playwright.Route) => {
    complain(`чужой запрос: ${route.request().method()} ${route.request().url()}`)
    await route.abort()
  })
}

/* Все контексты: фикстуры `page`, `browser.newContext()` и `browser.newPage()` идут через `newContext`. */
function guardBrowser(browser: playwright.Browser, rules: Rules): void {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options?: playwright.BrowserContextOptions) => {
    const context = await newContext(options)
    await guard(context, rules)
    return context
  }
}

/* Без стенда не пройдёт ни один тест, а ждал бы каждый свой срок. Остановить прогон воркеру нечем, кроме того же Ctrl+C. Сигнал — на
   выходе воркера: об отказе Playwright к этому времени уже доложил, а следующего воркера ещё не начал. Окну `--ui` и редактору он
   закрыл бы сам Playwright. */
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
 * `test` проекта, в котором браузер не ходит наружу: чужой запрос оборван, и тест на нём падает — как и на непойманной ошибке страницы
 * и на `console.error`. `base` — `test` из `@playwright/test` или `@nuxt/test-utils/playwright`.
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

/* `object`, а не тип фикстуры: проекту её имя ни к чему, а `base.extend` с параметрами проекта в типах её не принял бы. */
function readyStand(stack: StandOptions['stack']): object {
  return {
    standReady: [
      async ({}, use: () => Promise<void>, { workerIndex, config }: playwright.WorkerInfo) => {
        /* До тестов, а не посреди: воркеру, начатому взамен упавшего, минутная заминка соседа — не повод останавливать прогон. */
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
      /* Без срока: подъём стенда в срок теста не помещается. */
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
            /* Свои аргументы `chromium.launch()` главнее `launchOptions` из настроек, как и без нас. */
            const isChromium = type === library.chromium
            const rules = standRules(hosts, isChromium ? (options?.args ?? launchOptions.args ?? []) : [])
            const browser = await launch(isChromium ? { ...options, args: rules.args } : options)
            guardBrowser(browser, rules)
            return browser
          }
        }
        await use(library)
        /* Пришедшее после последнего теста воркера, из `afterAll`, иначе пропало бы. */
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
