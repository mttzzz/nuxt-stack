/* ОТКРЫВАЕТ СПИСКИ, МЕНЮ И ВКЛАДКИ и опускает клавиатуру на поля. Данных не трогает. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding, Spot } from '../browser/api.ts'
import { until } from '../wait.ts'
import type { InspectWindow } from '../window.ts'
import { at } from './finding.ts'
import { numbers } from './input.ts'

const MAX_POPUPS = 12
const MAX_TABS = 8
const MAX_FIELDS = 5

const FIELDS = 'textarea,input:not([type="checkbox"],[type="radio"],[type="file"],[type="hidden"])'
export const IN_POPUP = ':is([role="listbox"],[role="menu"],[role="dialog"],[role="alertdialog"])'

/* Поле в фокусе обязано остаться над клавиатурой телефона. */
async function underKeyboard(window: InspectWindow, field: Spot): Promise<Finding[]> {
  const { width, height } = window.page.viewportSize()!
  const visible = Math.round(height * (width > height ? 0.42 : 0.5))
  await window.click(field)
  await window.call('keyboard', visible)
  let hidden: string | undefined
  /* Каркас встаёт над клавишами не сразу и по дороге бывает на месте случайно: важен итог. */
  for (let tick = 0; tick < 10; tick += 1) {
    await delay(150)
    hidden = await window.call('hiddenField', visible)
    if (hidden === undefined && tick > 2) break
  }
  await window.call('keyboard', null)
  /* Человек не открывает её снова за доли секунды, и страница такого не ждёт. */
  await delay(600)
  return hidden === undefined ? [] : [at('поле под клавиатурой', field, hidden)]
}

/** Каждое поле страницы: виден ли текст, пока его набирают. */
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

const TRIGGERS = '[aria-haspopup]:not([aria-haspopup="false"]),[role="combobox"]'

/** Открывает каждый список, меню и окно с кнопки: поместились ли, есть ли имя, закрывает ли Escape. */
export async function popups(
  window: InspectWindow,
  { hasKeyboard }: { hasKeyboard: boolean },
): Promise<Finding[] | undefined> {
  const found: Finding[] = []
  const idOf = ({ rule, kind }: Finding): string => `${rule} | ${kind}`
  const usual = new Set((await window.call('measure', 'layout')).map(idOf))
  const tried = new Set<string>()
  const start = window.path()
  const { length: total } = await window.call('names', TRIGGERS)
  if (total === 0) return undefined

  for (let index = 0; index < total && tried.size < MAX_POPUPS; index += 1) {
    const trigger = await window.call('spot', TRIGGERS, index)
    /* В каждой строке таблицы своё меню, и все они одинаковы. */
    if (!trigger || tried.has(trigger.name)) continue
    tried.add(trigger.name)
    const { length: before } = await window.call('popups')
    const countOpen = async (): Promise<number> => (await window.call('popups')).length
    await window.click(trigger)
    const isOpen = await until(async () => window.path() !== start || (await countOpen()) > before, 600)
    if (window.path() !== start) {
      found.push(at('список увёл со страницы', trigger, `→ ${window.path()}`))
      return found
    }
    if (!isOpen) continue

    await delay(100)
    await window.call('finishAnimations')
    const { width, height } = window.page.viewportSize()!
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
    const inside = [...(await window.call('measure', 'layout')), ...(await window.axe(IN_POPUP))]
    for (const finding of inside.filter((one) => !usual.has(idOf(one)))) {
      found.push({ ...finding, where: `${trigger.name} → ${finding.where}` })
    }
    const field = hasKeyboard ? await window.call('spot', `${IN_POPUP} :is(${FIELDS})`, 0) : undefined
    if (field) found.push(...(await underKeyboard(window, field)))

    await window.press('Escape')
    if (await until(async () => (await countOpen()) <= before, 1_000)) continue
    found.push(at('список не закрыть клавишей Escape', trigger))
    await window.press('Escape')
    await window.click({ x: 2, y: 2 })
    await delay(300)
  }
  return found
}

/** Каждая вкладка — ещё одна страница. */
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
