/* THE VISIBLE PART OF THE PAGE WHILE THE ON-SCREEN KEYBOARD IS OPEN. The phone puts it over the page and shifts the page up until the field
   is in view: the header goes off the edge. The height of the page itself does not change, only `visualViewport` knows about the shift. */

/** The mark of `UDashboardNavbar`, which has nothing else to be told by. */
export const NAVBAR = 'nuxt-stack-navbar'

export interface VisibleArea {
  /** Where the visible part starts, px from the top of the page. */
  top: number
  height: number
}

/* A smaller difference is rounding, not a keyboard; the suggestion bar of an external keyboard is taller. */
const SLACK_PX = 20

/* A Home Screen app on an iPhone that has been rotated at least once reports, until restarted, only a strip
   above the keys as covered: 68 px instead of 369 (iOS 27.3). The page has nowhere to get the correct height from,
   so we remember the one from before the rotation. */
export const KEYS_BAR_PX = 100

/* The header and a field. With less (a Safari tab in landscape is 44 px) the frame would hide the field
   under the header: let the phone move the page to it. */
const LEAST_PX = 100

/* If the keyboard was not opened before the rotation. With a margin: a gap above the keys is better than a covered field. */
const KEYBOARD_PX = { upright: 400, sideways: 240 }

export type SeenViewport = Pick<VisualViewport, 'width' | 'height' | 'offsetTop' | 'scale'>

/** How many px the keyboard covered at this window width. */
export type KeyboardMemory = Readonly<Record<string, number>>

const coveredOf = (viewport: SeenViewport, pageHeight: number): number => pageHeight - Math.round(viewport.height)

/** The memory with the new measurement; the previous one if the cover is not a keyboard or the height is the same. */
export function rememberKeyboard(memory: KeyboardMemory, viewport: SeenViewport, pageHeight: number): KeyboardMemory {
  const covered = coveredOf(viewport, pageHeight)
  const width = Math.round(viewport.width)
  return covered > KEYS_BAR_PX && memory[width] !== covered ? { ...memory, [width]: covered } : memory
}

/** `null`: the whole page is visible, or the person pinch-zoomed it and moves it themselves. `turned` is a rotated iPhone's memory. */
export function visibleAreaOf(viewport: SeenViewport, pageHeight: number, turned?: KeyboardMemory): VisibleArea | null {
  if (Math.abs(viewport.scale - 1) > 0.01) return null
  const top = Math.max(0, Math.round(viewport.offsetTop))
  const covered = coveredOf(viewport, pageHeight)
  if (pageHeight - covered < LEAST_PX) return null
  if (covered <= SLACK_PX) return top > 1 ? { top, height: pageHeight - covered } : null
  if (turned === undefined || covered > KEYS_BAR_PX) return { top, height: pageHeight - covered }
  const usual = pageHeight > viewport.width ? KEYBOARD_PX.upright : KEYBOARD_PX.sideways
  return { top, height: pageHeight - (turned[Math.round(viewport.width)] ?? usual) }
}
