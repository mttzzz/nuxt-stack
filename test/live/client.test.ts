/* oxlint-disable typescript/no-unsafe-type-assertion -- поля `window` кладут фикстура и сам тест, тип у них свой */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { type Browser, chromium, type Page } from 'playwright-core'

import { useLiveSocket } from '../../src/live/client.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { startDev } from '../server/helpers/fixture.ts'

/* Прод-сборка потребителя с сокетом и настоящий Chromium. Сессию вместо Better Auth читает плагин фикстуры. */

setDefaultTimeout(60_000)

interface App {
  origin: string
  port: string
  stop: () => Promise<void>
}

/** Что фикстура и тест кладут в `window`. */
type ProbeWindow = Window & {
  liveLog: string[]
  liveUser: (user: string | undefined) => void
  dropLive: () => void
  socketsCreated: number
  jitter: number
  helloAt: number
}

let dir: string
let app: App
let browser: Browser
const cleanups: (() => Promise<unknown>)[] = []
let users = 0

async function start(port = '0'): Promise<App> {
  const server = spawnServer(dir, { PORT: port })
  const origin = await listeningUrl(server)
  return {
    origin,
    port: new URL(origin).port,
    async stop() {
      server.kill()
      await server.exited
    },
  }
}

beforeAll(async () => {
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['crossws'] })
  await buildFixture(dir, {})
  /* Уход и «Назад» проверяются по-настоящему: Playwright выключает back/forward cache, а в headless shell его нет вовсе. */
  ;[app, browser] = await Promise.all([
    start(),
    chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] }),
  ])
}, 180_000)

afterAll(async () => {
  await Promise.all([browser?.close(), app?.stop()])
  if (dir) await removeFixture(dir)
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- вкладка закрывается раньше своего сервера
    await cleanup()
  }
})

async function until(done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000
  // oxlint-disable-next-line no-await-in-loop -- ожидание события вкладки или сервера
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error('условие не наступило за 10 с')
    // oxlint-disable-next-line no-await-in-loop -- то же
    await Bun.sleep(10)
  }
}

interface State {
  size: number
  reads: number
}

async function control(params: Record<string, string> = {}, server = app): Promise<State> {
  const response = await fetch(`${server.origin}/api/control?${new URLSearchParams(params)}`, { method: 'POST' })
  return await response.json()
}

const log = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as ProbeWindow).liveLog)
/** Кадры и события сокета без чтений сессии. */
const frames = async (page: Page): Promise<string[]> => {
  const entries = await log(page)
  return entries.filter((entry) => !entry.startsWith('session '))
}
const created = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as ProbeWindow).socketsCreated)
const logged = (page: Page, entry: string, times = 1): Promise<void> =>
  until(async () => {
    const entries = await log(page)
    return entries.filter((item) => item === entry).length >= times
  })
const shown = (page: Page, text: 'online' | 'offline'): Promise<void> => page.getByText(text, { exact: true }).waitFor()

/* Своё событие вместо настоящего: безголовый Chromium вкладку не морозит и по команде отладчика их не шлёт. */
const emit = (page: Page, type: 'freeze' | 'resume' | 'pagehide' | 'pageshow'): Promise<unknown> =>
  page.evaluate((name) => {
    if (name === 'freeze' || name === 'resume') document.dispatchEvent(new Event(name))
    else window.dispatchEvent(new PageTransitionEvent(name, { persisted: true }))
  }, type)

interface TabOptions {
  user?: string
  server?: App
  prepare?: (page: Page) => Promise<unknown>
  /** Открыть и не ждать соединения. */
  connecting?: boolean
}

async function openTab({ user, server = app, prepare, connecting = false }: TabOptions = {}) {
  users += 1
  const name = user ?? `user${users}`
  const context = await browser.newContext()
  cleanups.push(() => context.close())
  await context.addCookies([{ name: 'user', value: name, url: server.origin }])
  const page = await context.newPage()
  const errors: string[] = []
  const consoleLines: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => consoleLines.push(message.text()))
  await page.addInitScript(() => {
    const probe = window as unknown as ProbeWindow
    probe.socketsCreated = 0
    window.WebSocket = class extends window.WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        probe.socketsCreated += 1
      }
    }
  })
  await prepare?.(page)
  await page.goto(server.origin)
  if (!connecting) {
    await shown(page, 'online')
    await logged(page, 'hello')
  }
  return { page, context, user: name, errors, consoleLines }
}

/** Часы вкладки под управлением теста с этого мига; сокет уже открыт. */
async function holdClock(page: Page): Promise<void> {
  const now = await page.evaluate(() => Date.now())
  await page.clock.pauseAt(now + 1_000)
}

const setUser = (page: Page, user: string | undefined): Promise<void> =>
  page.evaluate((value) => {
    ;(window as unknown as ProbeWindow).liveUser(value)
  }, user)

const installClock = (page: Page): Promise<void> => page.clock.install()
/** Часы под управлением теста, а разброс пауз — по верхней границе. */
const slowestPauses = async (page: Page): Promise<void> => {
  await page.clock.install()
  await page.addInitScript(() => {
    Math.random = () => 1
  })
}

describe('соединение', () => {
  test('кадры доходят, а брошенная onMessage ошибка соединение не рвёт', async () => {
    const { page, errors, user } = await openTab()

    await control({ action: 'send', user, text: 'boom' })
    await control({ action: 'send', user, text: 'after' })
    await logged(page, 'after')

    expect(await frames(page)).toEqual(['hello', 'boom', 'after'])
    expect(errors).toEqual(['boom'])
    expect(await created(page)).toBe(1)
  })

  test('после перезапуска сервера поднимается само, и onReconnect — раньше первого кадра', async () => {
    const own = await start()
    cleanups.push(own.stop)
    const { page } = await openTab({ server: own })

    await own.stop()
    await shown(page, 'offline')
    /* Хотя бы одна попытка в пустоту: сокет не открылся — перечитать сессию. */
    await logged(page, 'refused')
    const restarted = await start(own.port)
    cleanups.push(restarted.stop)
    await logged(page, 'hello', 2)

    const seen = await frames(page)
    expect(seen.filter((entry) => entry !== 'refused')).toEqual(['hello', 'reconnect', 'hello'])
    await shown(page, 'online')
  })

  test('скачивание файла переходом сокет не трогает', async () => {
    const { page, user } = await openTab()
    await page.evaluate(() => {
      window.addEventListener('beforeunload', () => (window as unknown as ProbeWindow).liveLog.push('beforeunload'))
    })

    const download = page.waitForEvent('download')
    await page.evaluate(() => {
      window.location.href = '/api/download'
    })
    await download
    await control({ action: 'send', user, text: 'after' })
    await logged(page, 'after')

    expect(await frames(page)).toEqual(['hello', 'beforeunload', 'after'])
    expect(await created(page)).toBe(1)
  })
})

describe('жизнь страницы', () => {
  test.each<[string, Parameters<typeof emit>[1][], Parameters<typeof emit>[1][]]>([
    ['заморозка', ['freeze'], ['resume']],
    ['уход в back/forward cache', ['pagehide'], ['pageshow']],
    ['оба события подряд', ['pagehide', 'freeze'], ['resume', 'pageshow']],
  ])('%s: сокет закрыт, на возврате открыт один новый и с onReconnect', async (_name, leave, comeBack) => {
    const { page } = await openTab()

    // oxlint-disable-next-line no-await-in-loop -- события идут по порядку
    for (const event of leave) await emit(page, event)
    await shown(page, 'offline')
    await until(async () => {
      const { size } = await control()
      return size === 0
    })
    // oxlint-disable-next-line no-await-in-loop -- то же
    for (const event of comeBack) await emit(page, event)
    await logged(page, 'hello', 2)

    expect(await frames(page)).toEqual(['hello', 'reconnect', 'hello'])
    expect(await created(page)).toBe(2)
  })

  test('незавершённое рукопожатие заморозка не трогает', async () => {
    const { reads } = await control()
    const { page, consoleLines } = await openTab({ user: 'slow1', connecting: true })
    await until(async () => (await control()).reads > reads)

    await emit(page, 'freeze')
    await emit(page, 'resume')
    await shown(page, 'online')

    expect(await created(page)).toBe(1)
    expect(consoleLines.filter((line) => line.includes('WebSocket'))).toEqual([])
  })

  test('рукопожатие, дозревшее на уже замершей странице, закрывается сразу и отказом не считается', async () => {
    const { reads } = await control()
    const closed = Promise.withResolvers<void>()
    const { page } = await openTab({
      user: 'slow2',
      connecting: true,
      prepare: async (tab) => {
        tab.on('websocket', (socket) => {
          socket.on('close', () => {
            closed.resolve()
          })
        })
      },
    })
    await until(async () => (await control()).reads > reads)

    await emit(page, 'pagehide')
    await closed.promise
    await until(async () => (await control()).size === 0)

    expect(await frames(page)).not.toContain('refused')
    expect(await created(page)).toBe(1)
  })

  test('отказ, пришедший на замершую страницу, — не отказ: на возврате она стучится снова', async () => {
    await control({ action: 'refuse', user: 'slow3' })
    const { reads } = await control()
    const closed = Promise.withResolvers<void>()
    const { page } = await openTab({
      user: 'slow3',
      connecting: true,
      prepare: async (tab) => {
        tab.on('websocket', (socket) => {
          socket.on('close', () => {
            closed.resolve()
          })
        })
      },
    })
    await until(async () => (await control()).reads > reads)

    await emit(page, 'freeze')
    await closed.promise
    expect(await frames(page)).toEqual([])
    await emit(page, 'resume')
    await logged(page, 'refused')

    expect(await created(page)).toBeGreaterThan(1)
  })

  test('настоящий уход и «Назад»: страница из back/forward cache переподключается', async () => {
    const { page, consoleLines } = await openTab()

    await page.goto(`${app.origin}/plain`)
    await until(async () => (await control()).size === 0)
    /* Страница из кеша не шлёт `load`. */
    await page.goBack({ waitUntil: 'commit' })
    /* Не из кеша страница загрузилась бы заново, и `reconnect` в журнале не было бы. */
    await logged(page, 'hello', 2)

    expect(await frames(page)).toEqual(['hello', 'reconnect', 'hello'])
    expect(consoleLines.filter((line) => line.includes('WebSocket'))).toEqual([])
  })
})

describe('отказ и выключение', () => {
  test('разлогиненная вкладка перечитывает сессию и перестаёт стучаться', async () => {
    const { page, context, user } = await openTab({ prepare: installClock })
    await holdClock(page)

    await context.clearCookies()
    await control({ action: 'close', user, code: '1012' })
    await shown(page, 'offline')
    /* Переподключение — отказ 401 — сессии нет. */
    await page.clock.runFor(1_000)
    await logged(page, 'session undefined')
    const attempts = await created(page)
    await page.clock.runFor(600_000)

    expect(await frames(page)).toEqual(['hello', 'refused'])
    expect(attempts).toBe(2)
    expect(await created(page)).toBe(2)
  })

  test.each([4401, 4403])(
    'код %d: по прежнему адресу стучится раз в 30–60 с и каждый раз зовёт onRefused, по новому — сразу и один раз',
    async (code) => {
      const { page, context, user } = await openTab({ prepare: slowestPauses })
      await holdClock(page)

      await control({ action: 'refuse', user })
      await control({ action: 'close', user, code: String(code) })
      await logged(page, 'refused')
      /* Не чаще: ни обычной лестницей, ни на возврате вкладки. */
      for (const attempt of [2, 3]) {
        // oxlint-disable-next-line no-await-in-loop -- попытки идут по очереди
        await page.clock.runFor(59_999)
        // oxlint-disable-next-line no-await-in-loop -- то же
        expect(await created(page)).toBe(attempt - 1)
        // oxlint-disable-next-line no-await-in-loop -- то же
        await page.clock.runFor(1)
        // oxlint-disable-next-line no-await-in-loop -- то же
        await logged(page, 'refused', attempt)
      }
      await emit(page, 'freeze')
      await emit(page, 'resume')
      await page.clock.runFor(1_000)
      expect(await created(page)).toBe(3)

      /* «Вернуться из входа как»: сессия снова есть, `enabled` не менялся — долгая пауза новому адресу не указ. */
      await context.addCookies([{ name: 'user', value: `${user}-back`, url: app.origin }])
      await setUser(page, `${user}-back`)
      await page.clock.runFor(1)
      await logged(page, 'hello', 2)
      /* Отложенной попытки по прежнему адресу не осталось: дальше минуты вторых сокетов нет. */
      await page.clock.runFor(35_000)
      await control({ action: 'send', user: `${user}-back`, text: 'alive' })
      await logged(page, 'alive')
      await page.clock.runFor(30_000)
      expect(await created(page)).toBe(4)
      expect((await control()).size).toBe(1)
    },
  )

  test('сервер снова пустил после 4401 — дальше обрывы лечатся обычной лестницей', async () => {
    const { page, user } = await openTab({ prepare: slowestPauses })
    await holdClock(page)

    await control({ action: 'close', user, code: '4401' })
    await logged(page, 'refused')
    await page.clock.runFor(60_000)
    await logged(page, 'hello', 2)
    await control({ action: 'close', user, code: '1012' })
    await shown(page, 'offline')
    await page.clock.runFor(2_000)
    await logged(page, 'hello', 3)
  })

  test('перечитать сессию после 4401 не вышло — следующий отказ перечитывает, и вкладка узнаёт о выходе', async () => {
    const { page, context, user } = await openTab({ prepare: slowestPauses })
    await holdClock(page)

    await context.clearCookies()
    await page.route('**/api/session', (route) => route.abort(), { times: 1 })
    await control({ action: 'close', user, code: '4401' })
    await logged(page, 'refused')
    await page.clock.runFor(60_000)
    await logged(page, 'session undefined')
    await page.clock.runFor(600_000)

    expect(await frames(page)).toEqual(['hello', 'refused', 'refused'])
    expect(await created(page)).toBe(2)
  })

  test('enabled, параметры и конец области: сокет закрывается и открывается вместе с ними', async () => {
    const { page, context } = await openTab({ prepare: installClock })
    await holdClock(page)

    await setUser(page, undefined)
    await until(async () => (await control()).size === 0)
    await context.addCookies([{ name: 'user', value: 'other', url: app.origin }])
    await setUser(page, 'other')
    await page.clock.runFor(1)
    await logged(page, 'hello', 2)
    await control({ action: 'send', channel: 'user:other', text: 'mine' })
    await logged(page, 'mine')
    expect(await frames(page)).toEqual(['hello', 'reconnect', 'hello', 'mine'])

    /* Смена параметров без выключения: прежний сокет закрыт, новый открыт сразу, а закрытие прежнего его не задевает. */
    await context.addCookies([{ name: 'user', value: 'third', url: app.origin }])
    await setUser(page, 'third')
    await page.clock.runFor(1)
    await logged(page, 'hello', 3)
    await until(async () => (await control()).size === 1)
    await page.clock.runFor(2_000)
    await control({ action: 'send', channel: 'user:third', text: 'yours' })
    await logged(page, 'yours')
    expect(await created(page)).toBe(3)

    await page.evaluate(() => {
      ;(window as unknown as ProbeWindow).dropLive()
    })
    await until(async () => (await control()).size === 0)
    await emit(page, 'resume')
    await emit(page, 'pageshow')
    await page.clock.runFor(600_000)
    expect(await created(page)).toBe(3)
  })
})

describe('пинг и паузы', () => {
  test('пинг раз в 30 с, ответ ждут 10 с; любой кадр — тоже признак жизни, «pong» проекту не виден', async () => {
    let pings = 0
    let isPongLost = false
    const { page, user } = await openTab({
      prepare: async (tab) => {
        await tab.clock.install()
        /* Разброс паузы — по верхней границе: переподключение ровно через секунду. */
        await tab.addInitScript(() => {
          Math.random = () => 1
        })
        await tab.routeWebSocket(/\/api\/ws/u, (route) => {
          const server = route.connectToServer()
          route.onMessage((message) => {
            pings += 1
            server.send(message)
          })
          server.onMessage((message) => {
            if (message !== 'pong') route.send(message)
            else if (!isPongLost) {
              route.send(message)
              /* Придёт после pong: по нему тест знает, что вкладка ответ получила. */
              route.send('delivered')
            }
          })
        })
      },
    })
    await holdClock(page)
    /* Сроки — от открытия сокета: `hello` приходит сразу за ним. */
    const openedAt = await page.evaluate(() => (window as unknown as ProbeWindow).helloAt)
    const runTo = async (sinceOpen: number): Promise<void> => {
      const now = await page.evaluate(() => Date.now())
      await page.clock.runFor(openedAt + sinceOpen - now)
    }

    await runTo(31_000)
    await logged(page, 'delivered')
    await runTo(45_000)
    expect(await frames(page)).toEqual(['hello', 'delivered'])
    await shown(page, 'online')

    isPongLost = true
    await runTo(61_000)
    await until(async () => pings === 2)
    /* Ответ на пинг потерян, но пришёл другой кадр — и даже ошибка onMessage на нём срок не оставляет. */
    await control({ action: 'send', user, text: 'boom' })
    await logged(page, 'boom')
    await runTo(75_000)
    await shown(page, 'online')

    await runTo(91_000)
    await until(async () => pings === 3)
    await runTo(99_000)
    await shown(page, 'online')
    await runTo(100_000)
    await shown(page, 'offline')
    await page.clock.runFor(1_000)
    await logged(page, 'hello', 2)

    expect(await frames(page)).toEqual(['hello', 'delivered', 'boom', 'reconnect', 'hello'])
  })

  test('пауза растёт вдвое до 30 с с разбросом вниз наполовину и сбрасывается только после 30 с жизни', async () => {
    const { page, user } = await openTab({
      prepare: async (tab) => {
        await tab.clock.install()
        await tab.addInitScript(() => {
          const probe = window as unknown as ProbeWindow
          probe.jitter = 1
          Math.random = () => probe.jitter
        })
      },
    })
    await holdClock(page)
    const sockets = await created(page)
    let refusals = 0
    /** Следующая попытка — ровно через `delay` мс; отказ по ней дошёл до вкладки. */
    const attemptAfter = async (delay: number): Promise<void> => {
      const before = await created(page)
      await page.clock.runFor(delay - 1)
      expect(await created(page)).toBe(before)
      await page.clock.runFor(1)
      expect(await created(page)).toBe(before + 1)
    }
    const refused = async (): Promise<void> => {
      refusals += 1
      await logged(page, 'refused', refusals)
    }

    await control({ action: 'refuse', user })
    await control({ action: 'close', user, code: '1012' })
    await shown(page, 'offline')
    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      // oxlint-disable-next-line no-await-in-loop -- попытки идут по очереди
      await attemptAfter(delay)
      // oxlint-disable-next-line no-await-in-loop -- то же
      await refused()
    }
    /* Выключение и включение паузу не обнуляют. */
    await page.evaluate((value) => {
      const probe = window as unknown as ProbeWindow
      probe.liveUser(undefined)
      setTimeout(() => {
        probe.liveUser(value)
      }, 0)
    }, user)
    await page.clock.runFor(1)
    expect(await created(page)).toBe(sockets + 7)
    await page.evaluate(() => {
      ;(window as unknown as ProbeWindow).jitter = 0
    })
    await attemptAfter(29_999)
    await refused()

    /* Нижняя граница разброса: половина потолка. Соединение, прожившее 10 с, счётчик не сбрасывает. */
    await control({ action: 'allow', user })
    await attemptAfter(15_000)
    await shown(page, 'online')
    await page.clock.runFor(10_000)
    await control({ action: 'close', user, code: '1012' })
    await shown(page, 'offline')
    await attemptAfter(15_000)
    await shown(page, 'online')

    await page.clock.runFor(31_000)
    await control({ action: 'close', user, code: '1012' })
    await shown(page, 'offline')
    await attemptAfter(500)
    await shown(page, 'online')
  })
})

test('на сервере и в голом bun test composable молчит', () => {
  const { isConnected } = useLiveSocket({ enabled: true, onMessage: () => {}, onRefused: () => {} })

  expect(isConnected.value).toBe(false)
})

describe('nuxt dev', () => {
  test('сокет открывается: Origin страницы сходится с Host, который видит приложение', async () => {
    const dev = await startDev(dir, {})
    cleanups.push(async () => {
      dev.kill('SIGTERM')
      await dev.exited
    })

    const { page } = await openTab({ server: { origin: dev.origin, port: '', stop: async () => {} } })

    expect(await frames(page)).toContain('hello')
  }, 120_000)
})
