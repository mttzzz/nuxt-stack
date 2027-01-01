/* OPENS LISTS, MENUS AND TABS and brings the keyboard up on fields. Does not touch data. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding, Spot } from '../browser/api.ts'
import { until } from '../wait.ts'
import { type InspectWindow, isAt } from '../window.ts'
import { at } from './finding.ts'
import { numbers } from './input.ts'

const MAX_POPUPS = 12
const MAX_TABS = 8
const MAX_FIELDS = 5

export const FIELDS = 'textarea,input:not([type="checkbox"],[type="radio"],[type="file"],[type="hidden"])'
export const IN_POPUP = ':is([role="listbox"],[role="menu"],[role="dialog"],[role="alertdialog"])'

/* The focused field must stay above the phone keyboard. */
export async function underKeyboard(window: InspectWindow, field: Spot): Promise<Finding[]> {
  const { width, height } = window.page.viewportSize()!
  const visible = Math.round(height * (width > height ? 0.42 : 0.5))
  await window.click(field)
  await window.call('keyboard', visible)
  let hidden: string | undefined
  /* The frame doesn't rise above the keys immediately and on the way can be in place by chance: the end result matters. */
  for (let tick = 0; tick < 10; tick += 1) {
    await delay(150)
    hidden = await window.call('hiddenField', visible)
    if (hidden === undefined && tick > 2) break
  }
  await window.call('keyboard', null)
  /* A person doesn't open the keyboard again within fractions of a second, and the page doesn't expect that. */
  await delay(600)
  return hidden === undefined ? [] : [at('поле под клавиатурой', field, hidden)]
}

/** Every field of the page: whether the text is visible while it is being typed. */
export async function keyboard(window: InspectWindow): Promise<Finding[] | undefined> {
  if ((await window.call('names', FIELDS)).length === 0) return undefined
  const found: Finding[] = []
  for (let index = 0; index < MAX_FIELDS; index += 1) {
    const field = await window.call('spot', FIELDS, index)
    if (!field) break
    found.push(...(await underKeyboard(window, field)))
    await window.press('Escape')
  }
  return found
}

/** What opening and closing takes: a page in Chromium and one on a phone both have it. */
export type Hands = Pick<InspectWindow, 'call' | 'click' | 'press' | 'path' | 'size' | 'axe'>

export const TRIGGERS = '[aria-haspopup]:not([aria-haspopup="false"]),[role="combobox"]'

/** What `trigger` has opened does not fit into the window. */
export async function outOfWindow(window: Hands, trigger: Spot): Promise<Finding[]> {
  const found: Finding[] = []
  const { width, height } = await window.size()
  for (const { left, top, right, bottom } of await window.call('popups')) {
    if (left < -1 || right > width + 1) {
      found.push(at('список за краем', trigger, `${Math.round(left)}…${Math.round(right)} при ширине ${width}`))
    }
    if (top < -1 || bottom > height + 1) {
      found.push(
        at('список выше или ниже окна', trigger, `${Math.round(top)}…${Math.round(bottom)} при высоте ${height}`),
      )
    }
  }
  return found
}

/** Opens every list, menu and dialog from its button: do they fit, do they have a name, does Escape close. */
export async function popups(
  window: Hands,
  {
    raise,
    tried = new Set(),
    hasKeys = true,
  }: {
    /** What typing into a field of what has opened shows. */
    raise?: (field: Spot) => Promise<Finding[]>
    /** Names of the buttons pressed already. */
    tried?: Set<string>
    /** Whoever holds the device has an Escape to press: without one it is only our way to close what has opened. */
    hasKeys?: boolean
  } = {},
): Promise<Finding[] | undefined> {
  const found: Finding[] = []
  const idOf = ({ rule, kind }: Finding): string => `${rule} | ${kind}`
  const usual = new Set((await window.call('measure', 'layout')).map(idOf))
  const most = tried.size + MAX_POPUPS
  const start = window.path()
  const { length: total } = await window.call('names', TRIGGERS)
  if (total === 0) return undefined

  for (let index = 0; index < total && tried.size < most; index += 1) {
    const trigger = await window.call('spot', TRIGGERS, index)
    /* Every table row has its own menu, and they are all identical. */
    if (!trigger || tried.has(trigger.name)) continue
    tried.add(trigger.name)
    const { length: before } = await window.call('popups')
    const countOpen = async (): Promise<number> => (await window.call('popups')).length
    await window.click(trigger)
    const hasLeft = (): boolean => !isAt(window, start)
    const isOpen = await until(async () => hasLeft() || (await countOpen()) > before, 600)
    if (hasLeft()) {
      found.push(at('список увёл со страницы', trigger, `→ ${window.path()}`))
      return found
    }
    if (!isOpen) continue

    await delay(100)
    await window.call('finishAnimations')
    found.push(...(await outOfWindow(window, trigger)))
    const inside = [...(await window.call('measure', 'layout')), ...(await window.axe(IN_POPUP))]
    for (const finding of inside.filter((one) => !usual.has(idOf(one)))) {
      found.push({ ...finding, where: `${trigger.name} → ${finding.where}` })
    }
    const field = raise ? await window.call('spot', `${IN_POPUP} :is(${FIELDS})`, 0) : undefined
    if (field) found.push(...(await raise!(field)))

    await window.press('Escape')
    if (await until(async () => (await countOpen()) <= before, 1_000)) continue
    if (hasKeys) found.push(at('список не закрыть клавишей Escape', trigger))
    await window.press('Escape')
    await window.click({ x: 2, y: 2 })
    await delay(300)
  }
  return found
}

/** Each tab is one more page. */
export async function tabs(window: InspectWindow): Promise<Finding[] | undefined> {
  const all = '[role="tab"]'
  const closed = await window.call('names', `${all}:not([aria-selected="true"])`)
  if (closed.length === 0) return undefined
  const found: Finding[] = []
  for (const { name } of closed.slice(0, MAX_TABS)) {
    const index = (await window.call('names', all)).findIndex((tab) => tab.name === name)
    const tab = index === -1 ? undefined : await window.call('spot', all, index)
    if (!tab) continue
    await window.click(tab)
    await window.ready()
    const inside = [...(await window.call('measure', 'open')), ...(await numbers(window))]
    found.push(...inside.map((finding) => ({ ...finding, where: `${name} → ${finding.where}` })))
  }
  return found
}
