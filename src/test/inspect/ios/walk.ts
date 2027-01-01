/* THE WALK ON DEVICES WITH iOS: the pages of the other walk, opened where people open them. */
import { rmSync } from 'node:fs'
import { join } from 'node:path'

// @ts-ignore: a project without Playwright does not have the module
import type { Browser } from '@playwright/test'

import { standHosts, standRules } from '../../e2e/stand.ts'
import { type Bridge, openBridge, type Visitor } from '../../ios/bridge.ts'
import {
  appFrom,
  boot,
  chooseDevices,
  type Found,
  type Kind,
  KINDS,
  listDevices,
  openAddress,
  shutDown,
} from '../../ios/devices.ts'
import { addToHomeScreen, driverAt, type Orientation } from '../../ios/driver.ts'
import { type MacPlace, openMac } from '../../ios/mac.ts'
import { type Address, findAddresses } from '../addresses.ts'
import type { Finding } from '../browser/api.ts'
import { type Report, readKnown, reportOf, REPORTS, type Seen, updateKnown, writeJson } from '../findings.ts'
import { browserCode } from '../page.ts'
import { album } from '../pictures.ts'
import { ofPage } from '../steps/finding.ts'
import { closeQuietly, reasonOf, WINDOWS } from '../visit.ts'
import { limits, within } from '../wait.ts'
import { type PagesOptions, sessionsBy } from '../walk.ts'
import { isAt, openWindow, type Session } from '../window.ts'
import { openPixels } from './pixels.ts'
import { drag, type Hand, keyboard, lists, look, turnAndBack, turnTyping, windows } from './steps.ts'
import { type HeldWindow, heldWindow, type Mode } from './window.ts'

/** What a device does with every page, and how it is held meanwhile. */
interface Program {
  mode: Mode
  hold: Orientation
  theme: 'light' | 'dark'
  /** Of its corners, in points. */
  radius: number
  steps: readonly (keyof typeof STEPS)[]
}

type StepRun = (hand: Hand, path: string) => Promise<Finding[] | undefined>
const STEPS = {
  вид: look,
  клавиатура: (hand) => keyboard(hand, 1),
  'клавиатура на краях': (hand) => keyboard(hand, 2),
  списки: lists,
  окна: windows,
} satisfies Record<string, StepRun>

/**
 * Every page on every device in both positions, both in Safari and as an app, would take hours, and most of it would be the same. So each
 * device looks at every page in the one way that is the worst for it, and the rest is seen once. Why these: docs/inspect.md.
 */
const PROGRAMS: Readonly<Record<Kind['id'], Program>> = {
  small: {
    mode: 'Safari',
    hold: 'PORTRAIT',
    theme: 'light',
    radius: 0,
    steps: ['вид', 'клавиатура на краях', 'списки'],
  },
  notch: { mode: 'Safari', hold: 'LANDSCAPE', theme: 'dark', radius: 53, steps: ['вид', 'клавиатура'] },
  newest: { mode: 'приложение', hold: 'PORTRAIT', theme: 'light', radius: 62, steps: ['вид', 'клавиатура', 'окна'] },
  mini: { mode: 'приложение', hold: 'PORTRAIT', theme: 'dark', radius: 21, steps: ['вид', 'клавиатура', 'списки'] },
  big: { mode: 'приложение', hold: 'LANDSCAPE', theme: 'light', radius: 30, steps: ['вид', 'окна'] },
}
/** The device whose every page is turned and turned back. */
const TURNED: Kind['id'] = 'newest'

/** Once per device, on the first page that lets it be done. */
const ONCE: Readonly<Record<string, StepRun>> = {
  'палец на шапке': drag,
  'поворот с клавиатурой': turnTyping,
}

export interface HeldWalkOptions {
  only?: string | undefined
  isUpdate?: boolean
  log?: (line: string) => void
  /** Which families of devices; all by default. */
  kinds?: readonly Kind[]
  /** Called with what gives the Mac back, for a walk that is cut off. */
  onOpen?: (giveBack: () => Promise<void>) => void
}

/** On the Mac, for WebDriverAgent. */
const DRIVER_PORT = 47_100
const STEP_MS = 90_000
const START_MS = 180_000

const GUEST: Visitor = { cookies: [], storage: [] }

/** What a browser would send with a session to the stand. */
function visitorOf(session: Session): Visitor {
  if (typeof session !== 'object') return GUEST
  const { cookies, origins } = session
  return { cookies, storage: origins.flatMap(({ localStorage }) => localStorage) }
}

interface Post {
  device: Found
  bridge: Bridge
  window: ReturnType<typeof heldWindow>
}

export async function walkHeld<Who>(
  browser: Browser,
  { stack, signIn, roles = {}, params = {}, ignore = [], theme }: PagesOptions<Who>,
  place: MacPlace,
  { only, isUpdate = false, log = () => {}, kinds = KINDS, onOpen }: HeldWalkOptions = {},
): Promise<Report> {
  const { origin } = new URL(stack.host)
  const { foreign } = standRules(standHosts(stack, [stack.host]), [])
  const [[, main] = [], ...others] = Object.entries(roles)
  const file = join(REPORTS, 'ios.json')
  const pictures = join(REPORTS, 'pictures', 'ios')
  /* A walk that never started must not leave the previous report and pictures in place of its own. */
  rmSync(file, { force: true })
  rmSync(pictures, { recursive: true, force: true })
  const known = readKnown() ?? {}
  const photograph = album(pictures, known)
  const seen: Seen[] = []
  const troubles: string[] = []
  const visited = new Set<string>()
  const tried = new Set<string>()
  const started = Date.now()
  const since = (from: number): string => `${String(Math.round((Date.now() - from) / 1000))} с`
  const sessionFor = sessionsBy(browser, origin, signIn)
  const visitorFor = async (who: Who | undefined): Promise<Visitor> =>
    who === undefined || signIn === undefined ? GUEST : visitorOf(await sessionFor(who))

  async function scout(): Promise<Address[]> {
    const session = main === undefined || signIn === undefined ? {} : { session: await sessionFor(main) }
    const scouts = await Promise.all(
      Array.from({ length: only === undefined ? 4 : 1 }, () =>
        openWindow(browser, { origin, foreign, ...WINDOWS.компьютер, ...session }),
      ),
    )
    const named = typeof params === 'function' ? params() : params
    const { addresses, missing } = await findAddresses(scouts, { params: named, ignore, only })
    await Promise.all(scouts.map(closeQuietly))
    troubles.push(...missing.map((page) => `${page}: на страницу не ведёт ни одна ссылка — назовите её адрес в params`))
    if (addresses.length === 0) throw new Error(troubles.join('\n'))
    log(`Адресов ${String(addresses.length)}: ${since(started)}`)
    return addresses
  }

  const note = (page: string, step: string, found: readonly Finding[]): void => {
    seen.push(
      ...found.map((finding) => ({ ...finding, page, step, look: `nuxt-stack inspect --ios --only '${page}'` })),
    )
  }

  /** Which role a page lets in that the first one may not see; an empty name: none. */
  const hosts = new Map<string, string>()

  /** Goes through the pages on one device; whatever happens to it, the others go on. */
  async function patrol({ device, window }: Post, addresses: readonly Address[]): Promise<void> {
    const { kind, name } = device
    const { mode, hold, radius, steps } = PROGRAMS[kind.id]
    const began = Date.now()
    const hand: Hand = { window, radius, pressed: new Set() }
    const left = new Set(Object.keys(ONCE))
    const forGuest: (Address & { ledTo: string })[] = []
    const strays: typeof forGuest = []
    let as = ''
    const how = (orientation = window.orientation()): string =>
      `${name}, ${window.mode()}${orientation === 'LANDSCAPE' ? ', лёжа' : ''}${as}`
    let failures = 0
    let shots = 0

    /** What the system shows instead of the page, or over it, is seen only on the screen. */
    async function shot(): Promise<string> {
      shots += 1
      const picture = join(pictures, `${kind.id}-${String(shots)}.png`)
      return window.driver.screenshot().then(
        (screen) => Bun.write(picture, screen).then(() => ` (${picture})`),
        () => '',
      )
    }
    const restart = async (visitor: Visitor): Promise<void> => {
      await window.start(mode, hold === 'PORTRAIT' ? ['LANDSCAPE', 'PORTRAIT'] : ['PORTRAIT', 'LANDSCAPE'])
      await window.enter(visitor, addresses[0]!.path)
    }
    async function attempt(page: string, step: string, path: string, work: () => Promise<void>): Promise<void> {
      try {
        await within(STEP_MS, work())
        failures = 0
      } catch (error) {
        failures += 1
        troubles.push(`${page}, ${how()}, ${step}: ${reasonOf(error)}${await shot()}`)
        if (failures > 2) throw new Error('устройство не отвечает', { cause: error })
        /* What was open stays open, and the next step would begin in the middle of it. */
        await within(STEP_MS, window.reload(path)).catch(async () => restart(await visitorFor(main)))
        await window.turn(hold)
      }
    }
    const turn = ({ page, path }: Address): Promise<void> =>
      attempt(page, 'поворот', path, async () => {
        const { sideways, back } = await turnAndBack(hand)
        note(page, how('LANDSCAPE'), sideways)
        note(page, how(), back)
      })
    async function inspect(address: Address): Promise<void> {
      const { page, path } = address
      visited.add(page)
      for (const step of steps) {
        /* Before anything is pressed: what opens then may stay. */
        if (step === 'окна' && kind.id === TURNED) await turn(address)
        await attempt(page, step, path, async () => {
          if (step !== 'вид' && !isAt(window, path)) await window.open(path)
          const found = await STEPS[step](hand, path)
          if (found === undefined) return
          tried.add(step)
          note(page, how(), found)
        })
      }
      for (const step of left) {
        await attempt(page, step, path, async () => {
          const found = await ONCE[step]!(hand, path)
          if (found === undefined) return
          left.delete(step)
          tried.add(step)
          note(page, how(), found)
        })
      }
    }

    const visitor = await visitorFor(main)
    let index = 0
    try {
      await within(START_MS, restart(visitor), 'начало')
      log(`${name}: открыт за ${since(began)}`)
      for (const address of addresses) {
        const { page, path } = address
        let isHere = false
        await attempt(page, 'открытие', path, async () => {
          isHere = await window.open(path)
        })
        if (isHere) await inspect(address)
        else forGuest.push({ ...address, ledTo: window.path() })
        index += 1
      }
      /* A sign-in page sends away whoever is signed in. */
      for (const address of forGuest) {
        const { page, path } = address
        await attempt(page, 'открытие гостем', path, async () => {
          if (await window.enter(GUEST, path)) await inspect(address)
          else strays.push(address)
        })
      }
      /* A page of another role: whoever it lets in looks at all of it, as the first role would. */
      for (const address of strays) {
        const { page, path, ledTo } = address
        const host = hosts.get(page)
        const candidates = host === undefined ? others : others.filter(([role]) => role === host)
        let isOpen = false
        for (const [role, who] of candidates) {
          await attempt(page, `открытие, роль ${role}`, path, async () => {
            isOpen = await window.enter(await visitorFor(who), path)
          })
          if (!isOpen) continue
          hosts.set(page, role)
          as = `, роль ${role}`
          await inspect(address)
          as = ''
          break
        }
        if (isOpen) continue
        hosts.set(page, '')
        note(page, how(), [ofPage('увело со страницы', '', `${path} → ${ledTo}`)])
      }
    } catch (error) {
      const rest = addresses.slice(index).map(({ page }) => page)
      troubles.push(
        `${name}: ${reasonOf(error)}${await shot()}; не дошёл до ${rest.length === 0 ? 'страниц гостя и других ролей' : rest.join(', ')}`,
      )
      return
    }
    log(`${name}: ${String(addresses.length)} страниц за ${since(began)}`)
    await openAsOthers(window, hand, how, name)
  }

  /* The pages of the other roles: their menus are shorter, their pages have other buttons. A device that is free takes the next role. */
  const queue = only === undefined ? [...others] : []
  let inner: readonly Address[] = []
  async function openAsOthers(window: HeldWindow, hand: Hand, how: () => string, name: string): Promise<void> {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const [role, who] = next
      const began = Date.now()
      let count = 0
      try {
        await window.enter(await visitorFor(who), '/')
        for (const { page, path } of inner) {
          await within(
            STEP_MS,
            (async () => {
              if (!(await window.open(path))) return
              count += 1
              note(page, `${how()}, роль ${role}`, await look(hand))
            })(),
          )
        }
      } catch (error) {
        troubles.push(`роль ${role}, ${name}: ${reasonOf(error)}`)
      }
      log(`Роль ${role}, ${name}: ${String(count)} страниц за ${since(began)}`)
    }
  }

  const mac = await openMac(place)
  const booted = new Map<string, string>()
  let tunnel: { close: () => void } | undefined
  const bridges: Bridge[] = []
  let isGiven = false
  async function giveBack(): Promise<void> {
    if (isGiven) return
    isGiven = true
    await Promise.all(
      [...booted.values()].map((udid) => shutDown(mac, udid).catch((error: unknown) => log(reasonOf(error)))),
    )
    tunnel?.close()
    await mac.release()
    await Promise.all(bridges.map((bridge) => bridge.close()))
  }
  onOpen?.(giveBack)
  try {
    const pixels = await openPixels(browser)
    const devices = chooseDevices(await listDevices(mac), kinds)
    const code = await browserCode()
    bridges.push(...devices.map(() => openBridge({ target: origin, code })))
    const there = devices.map((_, index) => DRIVER_PORT + index)
    const opened = await mac.tunnel({ there, back: bridges.map(({ port }) => port) })
    tunnel = opened
    log(`iOS ${devices[0]?.version ?? '?'}: ${devices.map(({ name }) => name).join(', ')}`)

    const addressesFound = within(limits.walkMs(0), scout(), 'поиск адресов')
    async function raise(device: Found, index: number): Promise<Post> {
      const url = `http://127.0.0.1:${String(opened.back[index])}`
      const udid = await boot(mac, device, there[index]!, (id) => booted.set(device.name, id))
      const driver = driverAt(opened.here[index]!)
      if (!(await driver.ready(60))) throw new Error('WebDriverAgent не отвечает')
      log(`${device.name}: поднят за ${since(started)}`)
      const bridge = bridges[index]!
      const window = heldWindow({
        bridge,
        driver,
        pixels,
        origin: url,
        theme: theme ?? PROGRAMS[device.kind.id].theme,
        openAddress: (address) => openAddress(mac, udid, address),
        install: () => addToHomeScreen(driver, device.kind.isPhone, () => appFrom(mac, udid, url)),
        photograph,
      })
      return { device, bridge, window }
    }
    await Promise.all(
      devices.map(async (device, index) => {
        const post = await raise(device, index).catch((error: unknown) => {
          troubles.push(`${device.name} не поднялся: ${reasonOf(error)}`)
        })
        const addresses = await addressesFound
        inner = addresses.filter(({ page }) => !page.includes('['))
        if (post) await patrol(post, addresses)
      }),
    )
    const missing = kinds.filter((kind) => !devices.some((device) => device.kind.id === kind.id))
    troubles.push(
      ...missing.map(({ id }) => `в симуляторе нет устройства вида ${id}`),
      ...queue.map(([role]) => `роль ${role}: не осталось устройства`),
    )
    await pixels.close()
  } finally {
    await giveBack()
  }

  const isComplete = only === undefined && troubles.length === 0
  if (isUpdate) updateKnown(seen, known, { by: 'ios', isComplete })
  const untried = [...Object.keys(STEPS), ...Object.keys(ONCE)].filter((step) => !tried.has(step))
  const report = reportOf(seen, known, { by: 'ios', isComplete, pages: visited.size, failures: troubles, untried })
  writeJson(file, report)
  log(`Обход: ${since(started)}`)
  return report
}
