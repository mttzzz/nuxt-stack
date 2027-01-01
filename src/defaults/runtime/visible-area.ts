/* THE VISIBLE PART OF THE PAGE WHILE THE ON-SCREEN KEYBOARD IS OPEN. The phone puts it over the page and shifts the page up until the field
   is in view: the header goes off the edge. The height of the page itself does not change, only `visualViewport` knows about the shift. */

/** The mark of `UDashboardNavbar`, which has nothing else to be told by. */
export const NAVBAR = 'nuxt-stack-navbar'
/** The mark of `UDashboardGroup`: such a page stands on the visible part, any other scrolls itself. */
export const SHELL = 'nuxt-stack-shell'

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

/* What the status bar of an iPhone may take: 20 with a button, 62 with an island. Anything else is a window caught on its way. */
const BAR_PX = { least: 20, most: 80 }

export type SeenViewport = Pick<VisualViewport, 'width' | 'height' | 'offsetTop' | 'scale'>

/** How many px the keyboard covered at this window width. */
export type KeyboardMemory = Readonly<Record<string, number>>

/** The status bar and the inset at the bottom, px, as they are while the phone gives both. */
export interface StatusBar {
  bar: number
  bottom: number
}
/** The same by the size of the screen: a backup may bring the storage to another phone. */
export type StatusBarMemory = Readonly<Record<string, number>>

export function statusBarOf(memory: StatusBarMemory, screenSize: string): StatusBar | undefined {
  const [bar, bottom] = [memory[`${screenSize} bar`], memory[`${screenSize} bottom`]]
  return bar === undefined || bottom === undefined ? undefined : { bar, bottom }
}

/** For a phone not seen with its bar yet. Of those without a button the least is taken: with an island the bar is 12-15 px higher, and the header of
 *  a page has that much above its words, while on the others more would be a blank strip. */
export function likelyStatusBar({ width, height }: Pick<Screen, 'width' | 'height'>): StatusBar {
  return Math.max(width, height) >= 2 * Math.min(width, height) ? { bar: 47, bottom: 34 } : { bar: 20, bottom: 0 }
}

/** The memory with the new numbers; the previous one if they are the same or the bar cannot be one. */
export function rememberStatusBar(
  memory: StatusBarMemory,
  screenSize: string,
  { bar, bottom }: StatusBar,
): StatusBarMemory {
  if (bar < BAR_PX.least || bar > BAR_PX.most) return memory
  const known = statusBarOf(memory, screenSize)
  if (known?.bar === bar && known.bottom === bottom) return memory
  return { ...memory, [`${screenSize} bar`]: bar, [`${screenSize} bottom`]: bottom }
}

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
