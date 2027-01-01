/* ONE PAGE: inspection steps in four windows: phone, phone with keyboard, phone with clock, computer. */
import type { Address } from './addresses.ts'
import type { Finding } from './browser/api.ts'
import type { Seen } from './findings.ts'
import { failures, idle, version } from './steps/failures.ts'
import { ofPage } from './steps/finding.ts'
import { hints } from './steps/hints.ts'
import { input, search } from './steps/input.ts'
import { dates, look, lookStretched, widths } from './steps/look.ts'
import { keyboard, popups, tabs, underKeyboard } from './steps/open.ts'
import { buttons, form, formOffline } from './steps/write.ts'
import type { Stretch } from './stretch.ts'
import { limits, within } from './wait.ts'
import { isAt, DESK, type InspectWindow, PHONE, type WindowOptions } from './window.ts'

export const WINDOWS = {
  телефон: { device: PHONE },
  'телефон с клавиатурой': { device: PHONE, hasKeyboard: true },
  'телефон с часами': { device: PHONE, hasClock: true },
  'телефон в Нью-Йорке': { device: PHONE, zone: 'America/New_York' },
  компьютер: { device: DESK, theme: 'dark' },
} satisfies Record<string, Partial<WindowOptions>>
export type WindowKind = keyof typeof WINDOWS

interface StepTools {
  path: string
  /** Menu and header buttons pressed on earlier pages, and icons hovered there. */
  pressed: Set<string>
  window: (kind: WindowKind) => Promise<InspectWindow>
}

export interface Step {
  name: string
  window: WindowKind
  /** Part of the quick inspection. */
  isQuick?: true
  data?: Stretch
  size?: { width: number; height: number }
  /** The page is already open and settled. `undefined`: nothing to do on it, e.g. there are no tabs. */
  run: (window: InspectWindow, tools: StepTools) => Promise<Finding[] | undefined>
}

export const STEPS: readonly Step[] = [
  {
    name: 'телефон',
    window: 'телефон',
    isQuick: true,
    run: async (window) => [...(await look(window)), ...(await window.call('stickies'))],
  },
  { name: 'длинные данные', window: 'телефон', isQuick: true, data: 'длинно', run: lookStretched },
  { name: 'поиск', window: 'телефон', isQuick: true, run: search },
  { name: 'клавиатура', window: 'телефон с клавиатурой', isQuick: true, run: keyboard },
  {
    name: 'телефон лёжа',
    window: 'телефон с клавиатурой',
    isQuick: true,
    size: { width: 844, height: 390 },
    run: async (window) => [
      ...(await window.call('measure', 'open')),
      ...((await keyboard(window)) ?? []),
      ...((await popups(window, { raise: (field) => underKeyboard(window, field) })) ?? []),
    ],
  },
  { name: 'списки', window: 'телефон', run: (window) => popups(window) },
  { name: 'вкладки', window: 'телефон', run: tabs },
  { name: 'ввод', window: 'телефон', run: input },
  { name: 'много данных', window: 'телефон', data: 'много', run: lookStretched },
  { name: 'нет данных', window: 'телефон', data: 'пусто', run: lookStretched },
  {
    name: 'часовой пояс',
    window: 'телефон',
    run: (window, tools) => dates(window, tools.path, () => tools.window('телефон в Нью-Йорке')),
  },
  { name: 'простой', window: 'телефон с часами', run: idle },
  { name: 'сбои чтения', window: 'телефон с часами', run: (window, { path }) => failures(window, path) },
  { name: 'новая версия', window: 'телефон с часами', run: version },
  {
    name: 'компьютер',
    window: 'компьютер',
    run: async (window, { pressed }) => [...(await look(window)), ...(await hints(window, pressed))],
  },
  { name: 'компьютер, длинные данные', window: 'компьютер', data: 'длинно', run: lookStretched },
  { name: 'ширины', window: 'компьютер', run: widths },
  { name: 'кнопки', window: 'компьютер', run: (window, { path, pressed }) => buttons(window, path, pressed) },
  { name: 'форма', window: 'компьютер', run: (window) => form(window) },
  { name: 'форма без сети', window: 'компьютер', run: formOffline },
]

export interface VisitOptions {
  /** Opens a window; `asGuest`: without signing in. */
  open: (kind: WindowKind, asGuest: boolean) => Promise<InspectWindow>
  steps: readonly Step[]
  pressed: Set<string>
  /** When the deadline of the whole crawl expires. */
  deadline: number
}

export interface Visit {
  seen: Seen[]
  /** Steps that failed. */
  failures: string[]
  /** Steps that found something to do on the page. */
  tried: string[]
  /** A signed-in user stays on the page: it is neither a sign-in page nor a fork. */
  isInner: boolean
}

/** A window that does not close holds nobody. */
export const closeQuietly = (window: InspectWindow): Promise<void> =>
  within(limits.closeMs, window.close()).catch(() => {})

export const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message.split('\n')[0]! : String(error)

type Opened = { window: InspectWindow; isForGuest: boolean } | { window: undefined; ledTo: string }

/** Opens the page in a guest window if it redirects a signed-in user; if it redirects a guest too, returns where to. */
export async function openEither(path: string, open: (asGuest: boolean) => Promise<InspectWindow>): Promise<Opened> {
  let ledTo = ''
  for (const isForGuest of [false, true]) {
    const window = await open(isForGuest)
    await window.open(path)
    if (isAt(window, path)) return { window, isForGuest }
    /* Where the page leads a signed-in user; the sign-in a guest is sent to says nothing of it. */
    ledTo ||= window.path()
    await closeQuietly(window)
  }
  return { window: undefined, ledTo }
}

export async function visit({ page, path }: Address, options: VisitOptions): Promise<Visit> {
  const { steps, pressed, deadline } = options
  const result: Visit = { seen: [], failures: [], tried: [], isInner: false }
  let asGuest = false
  const windows = new Map<WindowKind, InspectWindow>()
  const take = async (kind: WindowKind): Promise<InspectWindow> => {
    const window = windows.get(kind) ?? (await options.open(kind, asGuest))
    windows.set(kind, window)
    return window
  }
  const drop = async (): Promise<void> => {
    await Promise.all([...windows.values()].map(closeQuietly))
    windows.clear()
  }
  const note = (step: string, found: readonly Finding[]): void => {
    const command = `nuxt-stack inspect --only '${page}'`
    result.seen.push(...found.map((finding) => ({ ...finding, page, step, look: command })))
  }
  const ledAway = (to: string): Finding => ofPage('увело со страницы', '', `${path} → ${to}`)

  async function run(step: Step): Promise<Finding[]> {
    const window = await take(step.window)
    await window.page.setViewportSize(step.size ?? WINDOWS[step.window].device.viewport)
    window.faults = step.data === undefined ? {} : { data: step.data }
    await window.open(path)
    if (!isAt(window, path)) return [ledAway(window.path())]
    const crashed = async (): Promise<Finding[]> => {
      const what = await window.call('crash')
      return what === undefined ? [] : [ofPage('вместо страницы — экран ошибки', '', what)]
    }
    const found = await crashed()
    if (found.length > 0) return found
    const own = await step.run(window, { path, pressed, window: take })
    if (own === undefined) return found
    result.tried.push(step.name)
    /* Crashed while being worked on. A read failure is judged by the words on screen, not by who said them. */
    return window.faults.reads === undefined ? [...own, ...(await crashed())] : own
  }

  try {
    const opened = await within(
      limits.stepMs,
      openEither(path, (isForGuest) => options.open('телефон', isForGuest)),
    )
    if (opened.window === undefined) {
      note('открытие', [ledAway(opened.ledTo)])
      return result
    }
    asGuest = opened.isForGuest
    result.isInner = !asGuest
    windows.set('телефон', opened.window)
  } catch (error) {
    result.failures.push(`${page}, открытие: ${reasonOf(error)}`)
    return result
  }
  for (const step of steps) {
    if (Date.now() > deadline) {
      result.failures.push(`${page}, ${step.name}: срок обхода вышел`)
      break
    }
    try {
      note(step.name, await within(limits.stepMs, run(step)))
    } catch (error) {
      result.failures.push(`${page}, ${step.name}: ${reasonOf(error)}`)
      /* What was started in these windows is still running and would disrupt the next step. */
      await drop()
    }
  }
  await drop()
  return result
}
