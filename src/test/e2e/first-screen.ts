/* Первый экран глазами браузера: что пришло по сети, пока он не готов, и сколько раз подряд страница ждала ответа. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/* Проект без Playwright берёт из этого подпутя только бюджет: см. stand.ts. */
// @ts-ignore: модуля нет только у такого проекта
import type * as playwright from '@playwright/test'

export type FirstScreenKind = 'html' | 'js' | 'css' | 'font' | 'other'

export interface FirstScreenFile {
  url: string
  /** `other` — данные и картинки: в вес они не идут, а ждёт их страница так же. */
  kind: FirstScreenKind
  /** Тело ответа, каким оно пришло по сети: сжатое, без заголовков. */
  kb: number
  /** Каким по счёту ожиданием страница его получила. */
  step: number
}

export interface FirstScreen {
  /** Килобайты по сети. */
  html: number
  js: number
  css: number
  font: number
  /** Сколько раз подряд страница ждала ответа. */
  steps: number
  files: readonly FirstScreenFile[]
}

export interface FirstScreenPage<Fixtures> {
  /** Адрес от корня стенда, он же ключ в файле принятых чисел. */
  path: string
  /** Селектор Playwright того, ради чего страницу открывают: поле входа, строка списка. */
  ready: string
  /** Данные и вход — фикстурами проекта, вход — в `page` или `context` теста. Адрес, который известен только здесь, вернуть строкой. */
  prepare?: (fixtures: Fixtures, info: playwright.TestInfo) => unknown
}

type Accepted = Pick<FirstScreen, 'js' | 'css' | 'font' | 'steps'>

const KINDS: Partial<Record<string, FirstScreenKind>> = {
  Document: 'html',
  Script: 'js',
  Stylesheet: 'css',
  Font: 'font',
}
/* Замер повторяется байт в байт, запас — на мелкие правки. Доля не годится: 3 % тяжёлой страницы — это целый набор значков. */
const SPREAD_KB = 4
/* Запрос, который страница откладывает таймером короче этого срока, — всё то же ожидание. */
const QUIET_MS = 100
const READY_TIMEOUT_MS = 20_000

/* События протокола, только нужные поля. Поимённо, потому что у проекта без Playwright их типов нет. */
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
  redirectedRequestId?: string
  frameId: string
  resourceType: string
  request: { url: string }
}
interface Finished {
  requestId: string
  encodedBodyLength?: number
}

/* Ждёт ли этого сама страница. Воркер — не она (`loaderId` пуст), и о конце его ответов браузер ей не сообщает. `prefetch` — впрок: файл,
   который понадобится экрану, страница попросит ещё раз. favicon нужен браузеру с окном. `blob:` и `data:` по сети не идут. */
function isAwaited({ loaderId, type, initiator, request }: Asked): boolean {
  if (initiator.type === 'preflight') return true
  const isFavicon = type === 'Other' && initiator.type === 'other'
  const isPrefetch = request.headers['Sec-Purpose'] === 'prefetch'
  return loaderId !== '' && !isFavicon && !isPrefetch && request.url.startsWith('http')
}

/* Исполняется в странице раньше её кода. До простоя откладывают то, без чего экран обойдётся: Nuxt — страницы по ссылкам, трекер ошибок —
   себя. Ответа на `keepalive` и beacon не ждёт никто: так уходят отчёты. При замере не происходит ни того, ни другого. */
function dropLater(): void {
  const { fetch: send } = window
  Object.assign(window, {
    requestIdleCallback: () => 0,
    /* `fetch` берут и из пустого фрейма, которого уже нет: без `this` того, кто позвал, запрос бы не ушёл. */
    fetch(this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      const isDetached = init?.keepalive ?? (input as Request).keepalive
      return isDetached ? new Promise(() => {}) : Reflect.apply(send, this, [input, init])
    },
  })
  navigator.sendBeacon = () => true
}

/* Исполняется в странице и отвечает, когда та затихла: прошли короткие таймеры, за ними кадр (раскладка просит шрифты, наблюдатели — строки
   списка) и все задачи. Пока стиль в пути, кадров нет, поэтому у ожидания есть срок. */
async function settled(ms: number): Promise<boolean> {
  const idle = (delay: number) => scheduler.postTask(() => true, { priority: 'background', delay })
  await idle(ms)
  await Promise.race([new Promise(requestAnimationFrame), idle(ms * 4)])
  return idle(0)
}

/**
 * Открывает адрес с выключенным кешем и считает всё, что пришло по сети, пока не появилось `ready`, — вместе с тем, что попросил сам экран:
 * значками и шрифтом. Только Chromium: протокола DevTools у других движков нет.
 *
 * Ответы страница получает волнами: всё, о чём она попросила, уходит разом, а следующая волна — когда ответы пришли и страница затихла.
 * Число волн и есть число ожиданий подряд, поэтому занятая машина его не меняет.
 */
export async function measureFirstScreen(page: playwright.Page, address: string, ready: string): Promise<FirstScreen> {
  const cdp = await page.context().newCDPSession(page)
  const { frameTree } = await cdp.send('Page.getFrameTree')
  const files: FirstScreenFile[] = []
  const awaited = new Set<string>()
  /* Запросы, о которых браузер сперва спрашивает разрешения (OPTIONS): до ответа на него он их не остановит. */
  const afterPreflight = new Set<string>()
  /* Остановлены до следующей волны. */
  const held = new Map<string, { requestId: string; url: string; kind: FirstScreenKind }>()
  const sent = new Map<string, FirstScreenFile>()
  /* Адреса: страница попросила, а мы ещё не остановили, — или отправили, а ответа ещё нет. */
  const pending = new Map<string, string>()
  let navigation: string | undefined
  let events = 0
  let steps = 0

  /* Отказ — запроса больше нет: страница отменила его или ушла. */
  const send = (requestId: string) => void cdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
  const sendHeld = () => {
    if ([...held.keys()].some((id) => awaited.has(id))) steps += 1
    for (const [id, { requestId, url, kind }] of held) {
      send(requestId)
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
    const { requestId, networkId = requestId, redirectedRequestId, resourceType, request } = paused
    events += 1
    /* Шрифт браузер останавливает дважды, а ожидание это одно. Переадресация — ещё одно. */
    if (sent.has(networkId) && redirectedRequestId === undefined) {
      send(requestId)
      return
    }
    const isNavigation = resourceType === 'Document' && paused.frameId === frameTree.frame.id
    if (isNavigation) held.clear()
    pending.delete(networkId)
    held.set(networkId, { requestId, url: request.url, kind: KINDS[resourceType] ?? 'other' })
    /* Пока новая страница не пришла, прежнюю браузер ни о чём не спросит. */
    if (isNavigation) {
      navigation = networkId
      sendHeld()
    }
  })
  cdp.on('Network.responseReceived', ({ requestId, type }: { requestId: string; type: string }) => {
    /* Поток событий не кончится вовсе, а звук браузер качает, пока его слушают. */
    if (type === 'EventSource' || type === 'Media') pending.delete(requestId)
    if (requestId !== navigation) return
    /* Прежней страницы больше нет, и ответов на её запросы не будет. */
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
    /* Отменённого страница не ждёт, даже если остановка ещё в пути. */
    awaited.delete(requestId)
    pending.delete(requestId)
  })
  await Promise.all([
    cdp.send('Network.enable'),
    /* Перехват чужих адресов в `standTest` кеш и так выключает: числа с ним и без него обязаны быть одни. */
    cdp.send('Network.setCacheDisabled', { cacheDisabled: true }),
    cdp.send('Fetch.enable'),
  ])
  await page.addInitScript(dropLater)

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

/** Ожидания по порядку и самое тяжёлое: отсюда ищут причину. */
export function describeFirstScreen({ files }: Pick<FirstScreen, 'files'>): string {
  const pathOf = ({ url }: FirstScreenFile) => new URL(url).pathname
  const steps = [...Map.groupBy(files, ({ step }) => step)].map(([step, group]) => {
    /* Сперва данные: чаще всего ждут их. */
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

/* Легче — тоже расхождение: иначе потерянная предзагрузка выглядит успехом, а запас съедает следующая правка. */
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
 * По тесту на страницу: вес первого экрана и число ожиданий подряд — те, что приняты в `file` (путь от корня проекта). Новые числа
 * принимает `ACCEPT_FIRST_SCREEN=1`, команду целиком называет упавший тест.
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
          /* Какие фикстуры нужны, Playwright узнаёт из текста функции. */
          hook.toString = () => prepare.toString()
          test.beforeEach(hook)
        }
        test(path, async ({ context }: { context: playwright.BrowserContext }, info: playwright.TestInfo) => {
          /* Вкладка, в которой входили, будит соседей: весть о входе перезагрузила бы ту, что меряем. */
          await Promise.all(context.pages().map((page: playwright.Page) => page.close()))
          const screen = await measureFirstScreen(await context.newPage(), address, ready)
          const round = (kb: number) => Math.round(kb * 10) / 10
          const got = { js: round(screen.js), css: round(screen.css), font: round(screen.font), steps: screen.steps }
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
