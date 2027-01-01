/* WHAT IS DONE WITH A PAGE ON A DEVICE. The rules of place, words and lists are those of the other walk; here is what only a phone adds. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding, HeldScreen, Landmark, PageApi, Spot } from '../browser/api.ts'
import { ofPage } from '../steps/finding.ts'
import { FIELDS, IN_POPUP, outOfWindow, popups } from '../steps/open.ts'
import { BUTTONS, OPENS, SEND } from '../steps/write.ts'
import { until } from '../wait.ts'
import { isAt } from '../window.ts'
import type { HeldWindow } from './window.ts'

/** A device as the steps need it. */
export interface Hand {
  window: HeldWindow
  /** How round the corners of its screen are, in points. */
  radius: number
  /** Buttons pressed on earlier pages. */
  pressed: Set<string>
  /** Fields in a row that were tapped and have opened no keyboard. */
  deaf?: number
}

/** The boxes come in whole points, and a line may round otherwise. */
const SLACK = 2
/** After a turn an iPhone tells of the strip over the keys only, or of the keyboard it had before. A number this far from the measured one is
 *  wrong; keyboards differ by less: one offers passwords, another has digits. */
const LIE = 60
/** So many fields without a keyboard one after another are no chance. */
const MOST_DEAF = 8
const TOASTS = 'ol[data-slot="viewport"]'
/** A page moves its shell only when the numbers of the keyboard have settled. */
const FOLLOW_MS = 1_200

/** What stands elsewhere than it stood; `undefined`: all is in its place. */
export function displaced(before: readonly Landmark[], after: readonly Landmark[]): string | undefined {
  /* Something has come or gone, a notice say: the rest cannot be compared by its place in the row. */
  const later = Map.groupBy(after, ({ kind }) => kind)
  for (const [kind, marks] of Map.groupBy(before, (mark) => mark.kind)) {
    const same = later.get(kind) ?? []
    if (same.length !== marks.length) continue
    for (const [index, { box }] of marks.entries()) {
      const now = same[index]!.box
      if (box.some((value, side) => Math.abs(value - now[side]!) > SLACK))
        return `${kind}: было ${box.join(' ')}, стало ${now.join(' ')}`
    }
  }
  return undefined
}

export interface Pose {
  marks: Landmark[]
  screen: HeldScreen
}
export const poseOf = async ({ call, held }: HeldWindow): Promise<Pose> => ({
  screen: await held(),
  marks: await call('landmarks'),
})

/** The page after something that has to leave it as it was. */
export async function changed(window: HeldWindow, { marks, screen: usual }: Pose, after: string): Promise<Finding[]> {
  const judge = async (): Promise<Finding | undefined> => {
    const screen = await window.held()
    if (Math.abs(screen.view.scale - 1) > 0.01)
      return ofPage('страница осталась увеличенной', after, `в ${screen.view.scale.toFixed(2)} раза`)
    if (usual.isShell && Math.abs(screen.scrollY - usual.scrollY) > SLACK)
      return ofPage('раскладка не вернулась', after, `страница сдвинута на ${String(Math.round(screen.scrollY))} px`)
    if (Math.abs(screen.height - usual.height) > SLACK)
      return ofPage(
        'раскладка не вернулась',
        after,
        `окно было ${String(usual.height)} px, стало ${String(screen.height)}`,
      )
    const what = displaced(marks, await window.call('landmarks'))
    return what === undefined ? undefined : ofPage('раскладка не вернулась', after, what)
  }
  /* It may still be on its way. */
  let last: Finding | undefined
  await until(async () => (last = await judge()) === undefined, 1_500)
  return last ? [last] : []
}

/** The page as it stands: the rules of the other walk, and the edges of the screen. */
export async function look({ window, radius }: Hand): Promise<Finding[]> {
  const { screen, top } = window.frame()
  const uninvited = await window.call('uninvited')
  if (uninvited.length > 0) await window.lower()
  return [
    ...uninvited,
    ...(await window.call('measure', 'open')),
    ...(await window.call('stickies')),
    ...(await window.call('unstill')),
    ...(await window.call('underEdges', { above: top, screen, radius })),
  ]
}

/** A finger on the header drags an app that should stand still. In a tab the same gesture reloads the page. */
export async function drag({ window }: Hand): Promise<Finding[] | undefined> {
  if (window.mode() !== 'приложение' || !(await window.held()).isShell) return undefined
  const grip = await window.call('grip')
  /* A window left open would be dragged in its place. */
  if (grip === undefined || (await window.call('popups')).length > 0) return undefined
  /* A sheet over the page may begin under its header. */
  const usual = await window.call('moved')
  const { left, top } = window.frame()
  const from = { x: left + grip.x, y: top + grip.y }
  const moved = await window.driver.hold(from, { x: from.x, y: from.y + 180 }, async () => {
    let most = 0
    await until(async () => (most = Math.max(most, Math.abs((await window.call('moved')) - usual))) > 200, 1_300)
    return most
  })
  await window.still()
  return moved > 8
    ? [ofPage('страницу можно сдвинуть', 'палец на шапке', `уехала на ${String(Math.round(moved))} px`)]
    : []
}

/** Where the keyboard begins, in the boxes of the page. */
async function keyboardAt(window: HeldWindow): Promise<number> {
  const { view } = await window.held()
  const frame = window.frame()
  const free = frame.keyboard - frame.top
  return view.top + (Math.abs(view.height * view.scale - free) > LIE ? free : view.height)
}

const isTyping = async (window: HeldWindow): Promise<boolean> => {
  const { view, height } = await window.held()
  return view.height * view.scale < height - 40
}

/** What the keyboard has done to the page. The page may follow it in a while: what stays is told. */
async function covered(window: HeldWindow, header: string | undefined): Promise<Finding[]> {
  const isClear = async (): Promise<boolean> =>
    (await window.ask('typing', await keyboardAt(window), header)).length === 0
  if (await until(isClear, FOLLOW_MS)) return []
  return window.call('typing', await keyboardAt(window), header)
}

/** Taps the field and looks at what the keyboard leaves; `whileOpen`: something more to do before it is closed. */
export async function typeInto(hand: Hand, field: Spot, whileOpen?: () => Promise<Finding[]>): Promise<Finding[]> {
  const { window } = hand
  const header = await window.call('header')
  /* A list with a search puts the finger's keyboard up by itself. */
  const isUp = await isTyping(window)
  const before = await poseOf(window)
  if (!isUp) await window.click(field)
  if (!(await until(() => isTyping(window), 1_500))) {
    /* A field of a date or a list opens no keyboard. Many of them one after another are a device that does not hear the finger, and nothing found on
       it means nothing. */
    hand.deaf = (hand.deaf ?? 0) + 1
    if (hand.deaf < MOST_DEAF) return []
    hand.deaf = 0
    throw new Error(`${String(MOST_DEAF)} полей подряд не открыли клавиатуру`)
  }
  hand.deaf = 0
  await window.still()
  const found = await covered(window, header)
  if (whileOpen) found.push(...(await whileOpen()))
  await window.lower()
  if (isUp) return found
  const left = await changed(window, before, `после клавиатуры в поле «${field.name}»`)
  /* Nothing but a new page takes the zoom away, and all that is measured on it would be wrong. */
  if ((await window.held()).view.scale > 1.01) await window.reload(window.path())
  return [...found, ...left.map((finding) => ({ ...finding, kind: field.kind, isShared: field.isShared }))]
}

/** The keyboard on the first field of the page and on the last one: the lowest is the one to be covered. */
export async function keyboard(hand: Hand, most: number): Promise<Finding[] | undefined> {
  const { window } = hand
  const { length } = await window.call('names', FIELDS)
  if (length === 0) return undefined
  const found: Finding[] = []
  for (const index of new Set([length - 1, 0].slice(0, most))) {
    const field = await window.call('spot', FIELDS, index)
    if (field && !field.isReadOnly) found.push(...(await typeInto(hand, field)))
  }
  return found
}

/** The device is turned with the keyboard open, and back. */
export async function turnTyping(hand: Hand): Promise<Finding[] | undefined> {
  const { window } = hand
  const field = await window.call('spot', FIELDS, 0)
  if (!field) return undefined
  const start = window.orientation()
  return typeInto(hand, field, async () => {
    const found: Finding[] = []
    const header = await window.call('header')
    for (const to of [start === 'PORTRAIT' ? 'LANDSCAPE' : 'PORTRAIT', start] as const) {
      await window.turn(to)
      if (!(await isTyping(window))) continue
      const seen = await covered(window, header)
      found.push(...seen.map((finding) => ({ ...finding, what: `${finding.what}, после поворота с клавиатурой` })))
    }
    return found
  })
}

/* A write that was refused is told in a notice, and it would lie over what comes next. */
async function clearNotices({ window }: Hand, path: string): Promise<void> {
  if ((await window.call('names', `${TOASTS} > li`)).length > 0) await window.reload(path)
}

/** Lists and menus, with a finger. A list with a search brings the keyboard, and what that does to the page is judged by `typing` alone. */
export function lists(hand: Hand): Promise<Finding[] | undefined> {
  const { window } = hand
  const call = async <Name extends keyof PageApi>(
    name: Name,
    ...args: Parameters<PageApi[Name]>
  ): Promise<Awaited<ReturnType<PageApi[Name]>>> =>
    name === 'measure' && (await isTyping(window)) ? ([] as never) : window.call(name, ...args)
  return popups({ ...window, call }, { raise: (field) => typeInto(hand, field), tried: hand.pressed, hasKeys: false })
}

const MOST_WINDOWS = 6

/** The windows that plain buttons open: do they fit, and what does the keyboard do to them. */
export async function windows(hand: Hand, path: string): Promise<Finding[] | undefined> {
  const { window, pressed } = hand
  const found: Finding[] = []
  const send = new RegExp(SEND, 'iu')
  let opened = 0
  for (const { name, isShell } of await window.call('names', BUTTONS)) {
    const key = `${isShell ? '' : path} ${name}`
    if (opened === MOST_WINDOWS) break
    if (pressed.has(key) || (send.test(name) && !OPENS.test(name))) continue
    pressed.add(key)
    const usual = new Set((await window.call('measure', 'layout')).map(({ rule, kind }) => `${rule} | ${kind}`))
    const { length: before } = await window.call('popups')
    /* Right before the press: a page that is still growing would move the button out of sight, and its window with it. */
    const index = (await window.call('names', BUTTONS)).findIndex((other) => other.name === name)
    const button = index === -1 ? undefined : await window.call('spot', BUTTONS, index)
    if (!button) continue
    window.hold()
    await window.call('poke', BUTTONS, index)
    const isAnswered = async (): Promise<boolean> =>
      !isAt(window, path) || (await window.call('popups')).length > before
    /* A window that opens for the first time may have to load its code. */
    const isOpen = (await until(isAnswered, 400)) || (!window.isQuiet() && (await until(isAnswered, 3_000)))
    if (!isAt(window, path)) {
      await window.open(path)
      continue
    }
    if (!isOpen) {
      await clearNotices(hand, path)
      continue
    }
    opened += 1
    await delay(150)
    await window.call('finishAnimations')
    if (!(await window.call('isReady'))) await window.ready()
    const { screen, top } = window.frame()
    const inside = [
      ...(await outOfWindow(window, button)),
      ...(await window.call('measure', 'layout')),
      ...(await window.call('underEdges', { above: top, screen, radius: hand.radius })),
    ].filter(({ rule, kind }) => !usual.has(`${rule} | ${kind}`))
    const { length: fields } = await window.call('names', `${IN_POPUP} :is(${FIELDS})`)
    for (const at of new Set([fields - 1, 0])) {
      const field = fields === 0 ? undefined : await window.call('spot', `${IN_POPUP} :is(${FIELDS})`, at)
      if (field && !field.isReadOnly) inside.push(...(await typeInto(hand, field)))
    }
    found.push(...inside.map((finding) => ({ ...finding, where: `${name} → ${finding.where}` })))
    await window.press('Escape')
    if (!(await until(async () => (await window.call('popups')).length <= before, 1_000))) await window.reload(path)
  }
  await clearNotices(hand, path)
  return opened === 0 ? undefined : found
}

/** Turned and turned back: the page sideways, and whether it is the same afterwards. */
export async function turnAndBack(hand: Hand): Promise<{ sideways: Finding[]; back: Finding[] }> {
  const { window } = hand
  const before = await poseOf(window)
  await window.turn('LANDSCAPE')
  await window.ready()
  const sideways = await look(hand)
  await window.turn('PORTRAIT')
  return { sideways, back: await changed(window, before, 'после поворота туда и обратно') }
}
