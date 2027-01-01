/* BARE ICONS AND WHAT THEY SAY under the mouse: whoever moves the mouse asks here. */

import { CONTROL, nameOfBare } from '../../../hints/words.ts'
import { steady } from '../keys.ts'
import type { BareIcon, PageApi } from './api.ts'
import { elementAt, findingOn, isShown, kindOf, MENU, spotOf } from './boxes.ts'

/** How it looks: the class of its icon or the drawing itself; without one its name tells it from the others. */
const lookOf = (element: Element): string => {
  const icon = element.querySelector('.iconify, svg, img')
  return `${kindOf(element)} ${icon === null ? steady(nameOfBare(element)) : `${icon.getAttribute('class')} ${icon.innerHTML}`}`
}

export const bareIcons: PageApi['bareIcons'] = () => {
  const looks = new Map<string, BareIcon>()
  for (const element of document.querySelectorAll(CONTROL)) {
    if (!isShown(element) || element.matches(':disabled') || nameOfBare(element) === '') continue
    const look = lookOf(element)
    if (looks.has(look)) continue
    const isShell = element.closest(`header,${MENU}`) !== null
    looks.set(look, { look, kind: kindOf(element), isShell, spot: spotOf(element) })
  }
  return [...looks.values()]
}

const nextFrame = (): Promise<unknown> => new Promise((done) => requestAnimationFrame(done))

export const aimAt: PageApi['aimAt'] = async (spot) => {
  const element = elementAt(spot)
  if (!element || !isShown(element)) return undefined
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  /* The page is told of the scroll a frame later: then it would take away the hint the mouse has just called up, or scroll back. */
  await nextFrame()
  await nextFrame()
  const { left, top, width, height } = element.getBoundingClientRect()
  const [x, y] = [left + width / 2, top + height / 2]
  /* What lies over it is another rule's business. */
  return element.contains(document.elementFromPoint(x, y)) ? { x, y } : undefined
}

/* One on its way out is not one any more. */
export const countTooltips: PageApi['countTooltips'] = () =>
  [...document.querySelectorAll('[role="tooltip"]')].filter(
    (tooltip) => tooltip.textContent?.trim() && !tooltip.closest('[data-state="closed"],[hidden]'),
  ).length

export const verdictOnHint: PageApi['verdictOnHint'] = (spot, count) => {
  const element = elementAt(spot)
  if (!element) return undefined
  const byBrowser = element.closest('[title]:not([title=""])') || element.querySelector('svg > title') ? 1 : 0
  if (count + byBrowser === 1) return undefined
  return count + byBrowser === 0
    ? findingOn('значок без подсказки', element, 'мышь на нём, а что он делает, не сказано')
    : findingOn(
        'две подсказки у значка',
        element,
        `сразу ${count + byBrowser}${byBrowser ? ', одна из них title' : ''}`,
      )
}
