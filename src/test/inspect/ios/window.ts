/* A PAGE ON A DEVICE: opened in Safari or as an app from the Home Screen, asked through the bridge, touched by the finger. */
import { setTimeout as delay } from 'node:timers/promises'

import { type Bridge, ENTER, GONE, RULER, RULER_COLOR, type Visitor } from '../../ios/bridge.ts'
import type { Driver, Orientation } from '../../ios/driver.ts'
import type { Finding, HeldScreen, PageApi, Spot } from '../browser/api.ts'
import type { Camera } from '../pictures.ts'
import type { Hands } from '../steps/open.ts'
import { until } from '../wait.ts'
import { FINDS } from '../window.ts'
import type { Pixels } from './pixels.ts'

export type Mode = 'Safari' | 'приложение'

/** Where the page lies on the screen, in points. */
export interface Frame {
  screen: { width: number; height: number }
  left: number
  top: number
  /** Where the keyboard begins, with the strip over its keys. */
  keyboard: number
  /** The areas of the system over the page. */
  areas: HeldScreen['areas']
}

export interface HeldWindow extends Hands {
  driver: Driver
  mode: () => Mode
  orientation: () => Orientation
  frame: () => Frame
  held: () => Promise<HeldScreen>
  /** As `call`, without pictures: for what is asked again and again until it settles. */
  ask: HeldWindow['call']
  /** Opens the page; `false`: it leads elsewhere. */
  open: (path: string) => Promise<boolean>
  /** Loads the page anew, whatever became of the one that is open. */
  reload: (path: string) => Promise<boolean>
  enter: (visitor: Visitor, path: string) => Promise<boolean>
  ready: () => Promise<boolean>
  /** The page waits for nothing of the stand. */
  isQuiet: () => boolean
  turn: (orientation: Orientation) => Promise<void>
  /** Waits until the numbers of the screen no longer change. */
  still: () => Promise<HeldScreen>
  /** From now on writes are refused: something is about to be pressed. `click` and `press` call it themselves. */
  hold: () => void
  /** Takes the keyboard away. */
  lower: () => Promise<void>
  run: Bridge['run']
}

/** A page is ready when it has been waiting for nothing for this long. */
const CALM_MS = 300
const READY_MS = 10_000
const TICK_MS = 50
/** The keyboard and a turn move for about this long. */
const STILL_MS = 250
const MOVE_MS = 4_000
/** What an icon of the Home Screen runs in. */
const WEB_APP = 'com.apple.webapp'
const SAFARI = 'com.apple.mobilesafari'

const isGone = (error: unknown): boolean => error instanceof Error && error.message === GONE
const sameScreen = (a: HeldScreen, b: HeldScreen): boolean => JSON.stringify(a) === JSON.stringify(b)

export interface HeldWindowOptions {
  bridge: Bridge
  driver: Driver
  pixels: Pixels
  /** The address of the bridge as the device sees it. */
  origin: string
  theme: 'light' | 'dark'
  /** Opens an address in Safari. */
  openAddress: (url: string) => Promise<unknown>
  /** Puts the page open in Safari on the Home Screen; its name there. */
  install: () => Promise<string>
  /** Pictures of what has just been found, while it is on the screen. */
  photograph?: (camera: Camera, found: Finding[]) => Promise<void>
}

export function heldWindow({
  bridge,
  driver,
  pixels,
  origin,
  theme,
  openAddress,
  install,
  photograph,
}: HeldWindowOptions) {
  let mode: Mode = 'Safari'
  let orientation: Orientation = 'PORTRAIT'
  const frames = new Map<string, Frame>()

  const frame = (): Frame => {
    const known = frames.get(`${mode} ${orientation}`)
    if (known === undefined) throw new Error(`где страница на экране, ещё не измерено: ${mode}, ${orientation}`)
    return known
  }

  /** A page that goes elsewhere while it is asked: then the new one is asked. */
  async function run<T>(code: string, attemptsLeft = 2): Promise<T> {
    try {
      return await bridge.run<T>(code)
    } catch (error) {
      if (attemptsLeft === 0 || !isGone(error)) throw error
      return run(code, attemptsLeft - 1)
    }
  }

  const ask = <Name extends keyof PageApi>(
    name: Name,
    ...args: Parameters<PageApi[Name]>
  ): Promise<Awaited<ReturnType<PageApi[Name]>>> => {
    /* `undefined` among the arguments would become `null`. */
    const given = args.map((one: unknown) => JSON.stringify(one) ?? 'undefined').join(',')
    return run(`return nuxtStackInspect.${name}(${given})`)
  }
  const held = (): Promise<HeldScreen> => ask('held')

  /* The whole screen with a frame around the element: on a phone what is wrong is where it stands among the rest. */
  const camera: Camera = {
    route: () => ask('route'),
    async shoot(spot, file) {
      const box = await ask('boxOf', spot)
      if (box === undefined) return false
      const { view } = await held()
      const { left, top, screen } = frame()
      const culprit = {
        left: left + box.left,
        right: left + box.right,
        top: top + box.top - view.top,
        bottom: top + box.bottom - view.top,
      }
      const whole = { left: 0, top: 0, right: screen.width, bottom: screen.height }
      await Bun.write(file, await pixels.crop(await driver.screenshot(), whole, screen.width, culprit))
      return true
    },
  }

  const call = async <Name extends keyof PageApi>(
    name: Name,
    ...args: Parameters<PageApi[Name]>
  ): Promise<Awaited<ReturnType<PageApi[Name]>>> => {
    const result = await ask(name, ...args)
    /* A picture never fails a step. */
    if (photograph && FINDS.has(name)) await photograph(camera, result as Finding[]).catch(() => {})
    return result
  }

  async function ready(): Promise<boolean> {
    const deadline = Date.now() + READY_MS
    let calmSince = Date.now()
    while (Date.now() - calmSince < CALM_MS && Date.now() < deadline) {
      await delay(TICK_MS)
      const isCalm = bridge.isQuiet() && (await call('isReady').catch(() => false))
      if (!isCalm) calmSince = Date.now()
    }
    await call('setTheme', theme)
    await call('finishAnimations')
    return Date.now() < deadline
  }

  async function still(): Promise<HeldScreen> {
    const deadline = Date.now() + MOVE_MS
    let last = await held()
    for (let since = Date.now(); Date.now() - since < STILL_MS && Date.now() < deadline;) {
      await delay(TICK_MS)
      const now = await held()
      if (!sameScreen(now, last)) since = Date.now()
      last = now
    }
    return last
  }

  const pathOf = (address: string): string => address.split(/[?#]/u)[0]!
  const arrived = async (path: string): Promise<boolean> => {
    await ready()
    return pathOf(bridge.path()) === pathOf(path)
  }

  /** Waits for a page that was not there before. */
  async function fresh(before: string | undefined, isInstalled: boolean, seconds: number): Promise<void> {
    const isNew = (): boolean => {
      const page = bridge.page()
      return page !== undefined && page.id !== before && page.isInstalled === isInstalled
    }
    const { count: earlier } = bridge.asked()
    if (await until(isNew, seconds * 1_000)) return
    const { count, last } = bridge.asked()
    const what = count === earlier ? 'ничего не запросила' : `запросов ${String(count - earlier)}, последний ${last}`
    throw new Error(`страница на устройстве не открылась: ${what}`)
  }

  async function load(address: string): Promise<void> {
    const before = bridge.page()?.id
    bridge.isHeld = false
    /* The page may be gone before its answer is here. */
    await run(`setTimeout(() => location.replace(${JSON.stringify(address)}), 50)`, 0).catch((error: unknown) => {
      if (!isGone(error)) throw error
    })
    await fresh(before, mode === 'приложение', 20)
  }

  async function measureFrame(): Promise<void> {
    const screen = await driver.size()
    const [x, y] = [screen.width / 2, screen.height / 2]
    const isTapped = async (): Promise<boolean> => run<boolean>('return window.tapped !== undefined')
    await run('delete window.tapped')
    let isHeard = false
    for (let attemptsLeft = 4; !isHeard && attemptsLeft > 0; attemptsLeft -= 1) {
      await driver.tap({ x, y })
      isHeard = await until(isTapped, 1_500)
    }
    if (!isHeard) throw new Error('страница не услышала нажатия')
    const [atX, atY] = await run<[number, number]>('return window.tapped')
    const [left, top] = [x - atX, y - atY]
    const { view: free } = await held()
    const isTyping = async (): Promise<boolean> => (await held()).view.height < free.height - 40
    /* The field of the ruler is at its top. A tap right after a turn or a start may be lost. */
    let isOpen = false
    for (let attemptsLeft = 4; !isOpen && attemptsLeft > 0; attemptsLeft -= 1) {
      await driver.tap({ x, y: top + 32 })
      isOpen = await until(isTyping, 2_000)
    }
    if (!isOpen) throw new Error('клавиатура не открылась')
    await still()
    const keyboard = await pixels.paintedDownTo(await driver.screenshot(), RULER_COLOR, top + 32, screen.width)
    await call('leave')
    await until(async () => !(await isTyping()), 4_000)
    /* Read last: the areas come after the turn. */
    const { areas } = await still()
    frames.set(`${mode} ${orientation}`, { screen, left, top, keyboard, areas })
  }

  let icon: string | undefined
  async function launch(): Promise<void> {
    const before = bridge.page()?.id
    if (mode === 'Safari') {
      await openAddress(`${origin}${RULER}`)
      return fresh(before, false, 40)
    }
    const open = async (): Promise<void> => {
      await driver.stop(WEB_APP)
      await driver.home()
      await driver.openIcon(icon!)
      await fresh(before, true, 15)
    }
    /* On a Mac that is busy an app may stay white for good; closed and opened again, it is well. */
    await open().catch(open).catch(open)
  }

  const window = {
    driver,
    mode: () => mode,
    orientation: () => orientation,
    frame,
    held,
    ready,
    isQuiet: bridge.isQuiet,
    still,
    call,
    ask,
    run,
    path: () => bridge.path(),
    /* Colours and names are the same as in the other walk. */
    axe: async () => [],
    async size() {
      const { width, height } = await held()
      return { width, height }
    },
    async click({ x, y }: Pick<Spot, 'x' | 'y'>) {
      bridge.isHeld = true
      const { view } = await held()
      const { left, top } = frame()
      await driver.tap({ x: left + x, y: top + y - view.top })
    },
    /* A phone has no such keys: the page is told of them. */
    async press(key: string) {
      bridge.isHeld = true
      const event = JSON.stringify({ key, bubbles: true, cancelable: true })
      await run(`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', ${event}))`)
    },
    hold() {
      bridge.isHeld = true
    },
    async lower() {
      await call('leave')
      const isUp = async (): Promise<boolean> => {
        const { height, view } = await held()
        return view.height * view.scale > height - 40
      }
      await until(isUp, 3_000)
      await still()
    },
    async turn(to: Orientation) {
      if (to === orientation) return
      const { width } = await held()
      await driver.turn(to)
      orientation = to
      await until(async () => (await held()).width !== width, 5_000)
      /* The areas of the notch may come after everything else has come to rest. */
      const areas = JSON.stringify(frames.get(`${mode} ${to}`)?.areas)
      if (areas !== undefined) await until(async () => JSON.stringify((await held()).areas) === areas, 1_500)
      await still()
    },
    async open(path: string) {
      if (pathOf(bridge.path()) !== pathOf(path)) {
        /* A person closes a hint by the very tap that leads away. */
        await window.press('Escape')
        await ask('leave')
        bridge.isHeld = false
        /* A page that is loaded anew for it is gone with the question. */
        const isLet = await run<boolean>(`return nuxtStackInspect.push(${JSON.stringify(path)})`, 0).catch(
          (error: unknown) => {
            if (isGone(error)) return true
            throw error
          },
        )
        if (!isLet) return false
      }
      return arrived(path)
    },
    async reload(path: string) {
      await load(path)
      return arrived(path)
    },
    async enter(visitor: Visitor, path: string) {
      bridge.visitor = visitor
      await load(`${ENTER}?to=${encodeURIComponent(path)}`)
      await until(() => !bridge.path().startsWith(ENTER), 10_000)
      return arrived(path)
    },
    /** Opens Safari or the app, and finds out where the page lies on the screen: upright, and sideways if asked. */
    async start(where: Mode, orientations: readonly Orientation[]) {
      if (where === 'приложение' && icon === undefined) {
        const add = async (): Promise<string> => {
          await driver.stop(SAFARI)
          await launch()
          return install()
        }
        icon = await add().catch(add).catch(add)
      }
      mode = where
      await launch()
      /* The app opens the portal, and the address of the ruler is one of the portal. */
      if (where === 'приложение') await load(RULER)
      for (const one of orientations) {
        await window.turn(one)
        /* A page that has just been turned may miss every tap; one that is loaded anew does not. */
        await measureFrame()
          .catch(() => load(RULER).then(measureFrame))
          .catch(() => load(RULER).then(measureFrame))
      }
      /* An app that has been turned, or has had a keyboard, is another one for iOS until it is opened anew. */
      if (where === 'приложение') await launch()
    },
  }
  return window satisfies HeldWindow & { start: unknown }
}
