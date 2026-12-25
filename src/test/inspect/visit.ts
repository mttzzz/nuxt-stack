/* ОДНА СТРАНИЦА: шаги осмотра в четырёх окнах — телефон, телефон с клавиатурой, телефон с часами, компьютер. */
import type { Address } from './addresses.ts'
import type { Finding } from './browser/api.ts'
import type { Seen } from './findings.ts'
import { failures, idle, version } from './steps/failures.ts'
import { ofPage } from './steps/finding.ts'
import { input, search } from './steps/input.ts'
import { dates, look, lookStretched, widths } from './steps/look.ts'
import { keyboard, popups, tabs } from './steps/open.ts'
import { buttons, form, formOffline } from './steps/write.ts'
import type { Stretch } from './stretch.ts'
import { limits, within } from './wait.ts'
import { DESK, type InspectWindow, PHONE, type WindowOptions } from './window.ts'

const CLOSE_MS = 8_000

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
  /** Кнопки меню и шапки, нажатые на прежних страницах. */
  pressed: Set<string>
  window: (kind: WindowKind) => Promise<InspectWindow>
}

export interface Step {
  name: string
  window: WindowKind
  /** Входит в быстрый осмотр. */
  isQuick?: true
  data?: Stretch
  size?: { width: number; height: number }
  /** Страница уже открыта и стоит. `undefined` — делать на ней нечего: нет, скажем, вкладок. */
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
      ...((await popups(window, { hasKeyboard: true })) ?? []),
    ],
  },
  { name: 'списки', window: 'телефон', run: (window) => popups(window, { hasKeyboard: false }) },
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
  { name: 'компьютер', window: 'компьютер', run: look },
  { name: 'компьютер, длинные данные', window: 'компьютер', data: 'длинно', run: lookStretched },
  { name: 'ширины', window: 'компьютер', run: widths },
  { name: 'кнопки', window: 'компьютер', run: (window, { path, pressed }) => buttons(window, path, pressed) },
  { name: 'форма', window: 'компьютер', run: (window) => form(window) },
  { name: 'форма без сети', window: 'компьютер', run: formOffline },
]

export interface VisitOptions {
  /** Открывает окно; `asGuest` — без входа. */
  open: (kind: WindowKind, asGuest: boolean) => Promise<InspectWindow>
  steps: readonly Step[]
  pressed: Set<string>
  /** Когда кончается срок всего обхода. */
  deadline: number
}

export interface Visit {
  seen: Seen[]
  /** Шаги, которые не удались. */
  failures: string[]
  /** Шаги, которым на странице нашлось дело. */
  tried: string[]
  /** Вошедший на странице остаётся: это не вход и не развилка. */
  isInner: boolean
}

/** Окно, которое не закрывается само, закроет конец браузера. */
export const closeQuietly = (window: InspectWindow): Promise<void> => within(CLOSE_MS, window.close()).catch(() => {})

export const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message.split('\n')[0]! : String(error)

const isAt = (window: InspectWindow, path: string): boolean => window.path().split('?')[0] === path.split('?')[0]

type Opened = { window: InspectWindow; isForGuest: boolean } | { window: undefined; ledTo: string }

/** Открывает страницу окном гостя, если вошедшего она уводит; увела и гостя — отдаёт, куда. */
export async function openEither(path: string, open: (asGuest: boolean) => Promise<InspectWindow>): Promise<Opened> {
  let ledTo = ''
  for (const isForGuest of [false, true]) {
    const window = await open(isForGuest)
    await window.open(path)
    if (isAt(window, path)) return { window, isForGuest }
    ledTo = window.path()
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
    /* Упала под руками. О сбое чтения судят по словам на экране, а не по тому, кто их сказал. */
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
      /* Начатое в этих окнах ещё идёт и мешало бы следующему шагу. */
      await drop()
    }
  }
  await drop()
  return result
}
