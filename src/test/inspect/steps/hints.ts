/* HOVERS WHAT IS A BARE ICON: a person with a mouse has to learn what it does. Presses nothing. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding } from '../browser/api.ts'
import { until } from '../wait.ts'
import type { InspectWindow } from '../window.ts'

/** Reka's own delay is 0.7 s. */
const APPEAR_MS = 1_300
const LEAVE_MS = 600
/** A page has a few; more of them are made of its data. */
const MAX_ICONS = 24

/** One of each look. `known`: those of the menu and the header seen on earlier pages, looked at once per portal. */
export async function hints(window: InspectWindow, known: Set<string>): Promise<Finding[]> {
  const { mouse } = window.page
  const found: Finding[] = []
  const silent = new Set<string>()
  const keyOf = (look: string): string => `подсказка ${look}`
  const icons = (await window.call('bareIcons')).filter(({ look }) => !known.has(keyOf(look)))
  if (icons.length === 0) return found
  /* A page may write at a mere hover. */
  window.hold()
  for (const { look, kind, isShell, spot } of icons.slice(0, MAX_ICONS)) {
    /* The next one of the same place would be the same cause, and a silent one takes the whole wait. */
    if (silent.has(kind)) continue
    await mouse.move(0, 0)
    await until(async () => (await window.call('countTooltips')) === 0, LEAVE_MS)
    const before = await window.call('countTooltips')
    const point = await window.call('aimAt', spot)
    if (!point) continue
    if (isShell) known.add(keyOf(look))
    /* As a hand does it, in several moves: the first ones over it may still count as the way out of the last tooltip. */
    await mouse.move(point.x - 3, point.y - 3)
    await mouse.move(point.x, point.y, { steps: 3 })
    if (await until(async () => (await window.call('countTooltips')) > before, APPEAR_MS)) await delay(50)
    const finding = await window.call('verdictOnHint', spot, (await window.call('countTooltips')) - before)
    if (!finding) continue
    silent.add(kind)
    found.push(finding)
  }
  await mouse.move(0, 0)
  return found
}
