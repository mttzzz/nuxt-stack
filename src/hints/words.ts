/* WHO SPEAKS. An icon without a word beside it says its name; `data-hint` says something of its own on anything, `data-hint-cut` only while the
   words on the page are cut. The inspection of pages asks the same questions, so there is no Vue here. */

/** What is pressed. */
export const CONTROL = 'button, a, [role="button"]'
const HINTED = '[data-hint], [data-hint-cut]'
const SPEAKING = `${HINTED}, ${CONTROL}, [role="img"][aria-label]`
/** A press of it does something. */
const WORKING = `${CONTROL}, input, select, textarea, label, summary, tr[tabindex], [role="option"], [role^="menuitem"], [role="treeitem"]`
const LOCKED = ':disabled, [aria-disabled="true"]'
const ICON = 'svg, img, .iconify'
/** Larger is a picture, a chart or a whole card, not an icon. */
export const ICON_MAX = { width: 240, height: 96 }
/** An empty control without an icon is a dot or a sample of colour while it is as small as this. Larger it is a cover laid over a card. */
const DOT_MAX = 48

type Speaker = HTMLElement | SVGElement

const boxOf = (element: Element): DOMRect => element.getBoundingClientRect()

/** Nothing of it can be seen: `sr-only`, `hidden`, a zero font. */
const isUnseen = ({ width, height }: DOMRect): boolean => width <= 1 || height <= 1

/** The words inside, and those of them that can be seen. */
function textOf(element: Element): { all: string; seen: string } {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  const all: string[] = []
  const seen: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue!.trim()
    if (text === '' || node.parentElement?.closest('title, style')) continue
    all.push(text)
    range.selectNodeContents(node)
    let isSeen = !isUnseen(range.getBoundingClientRect())
    for (let box = node.parentElement; isSeen && box && box !== element; box = box.parentElement) {
      isSeen = !isUnseen(boxOf(box)) || getComputedStyle(box).display === 'contents'
    }
    if (isSeen) seen.push(text)
  }
  return { all: all.join(' '), seen: seen.join(' ') }
}

/** `data-hint=""` on it or around it: the project wants silence here. */
const isHushed = (element: Element): boolean => element.closest<Speaker>('[data-hint]')?.dataset.hint === ''

const isControl = (element: Element): boolean => element.matches(CONTROL)

/** The words of an image that stand right beside it: a picture of a person and the name. */
const isBeside = (element: Element, name: string): boolean =>
  [element.parentElement, element.parentElement?.parentElement].some((box) => box?.textContent?.includes(name))

/** The name of an icon that has no words to be seen; empty for anything else. */
export function nameOfBare(element: Element): string {
  const box = boxOf(element)
  if (box.width > ICON_MAX.width || box.height > ICON_MAX.height || isHushed(element)) return ''
  const label = element.getAttribute('aria-label')?.trim()
  if (!isControl(element)) {
    /* An image inside something that speaks is a part of it. */
    const holder = element.parentElement?.closest(`${CONTROL}, [data-hint]`)
    const isPart = holder && (!isControl(holder) || nameOfBare(holder) !== '')
    return !label || isPart || isBeside(element, label) ? '' : label
  }
  /* Their words stand beside them; and the arrow inside a field with a list is a part of the field. */
  if (element.matches('[role="switch"], [role="checkbox"], [tabindex="-1"][aria-haspopup="listbox"]')) return ''
  const { all, seen } = textOf(element)
  const name = label || all
  if (/\p{L}/u.test(seen) || !/\p{L}/u.test(name)) return ''
  if (element.querySelector(ICON)) return name
  /* A radio button without an icon has its words beside it, a page of a list is a number. */
  const isDot = box.width <= DOT_MAX && box.height <= DOT_MAX && !/\d/u.test(seen) && !element.ariaChecked
  return isDot ? name : ''
}

/** Said already: by a tooltip of its own, by the browser's, or by the menu or the window that it has opened. */
export const isTold = (element: Element): boolean =>
  /* Reka marks so what has a tooltip or a card under the mouse. */
  element.closest('[data-grace-area-trigger], [title]:not([title=""])') !== null ||
  element.querySelector('svg > title') !== null ||
  (element.ariaHasPopup !== null && element.ariaExpanded === 'true')

/** Some of its words are behind the edge of a box that hides them, in one line or in several. */
const isCut = (element: Element): boolean =>
  [element, ...element.querySelectorAll('*')].some((box) => {
    const { scrollWidth, clientWidth, scrollHeight, clientHeight } = box
    const [across, down] = [scrollWidth - clientWidth, scrollHeight - clientHeight]
    /* `sr-only` hides all of its words on purpose. */
    if ((across <= 0 && down <= 0) || clientWidth <= 1) return false
    const { overflowX, overflowY, fontSize } = getComputedStyle(box)
    /* In a tight line the letters of some fonts reach out of the box by a few pixels; a line that is cut is a whole one. */
    return (
      (across > 0 && overflowX !== 'visible') || (down > Number.parseFloat(fontSize) / 2 && overflowY !== 'visible')
    )
  })

/** The words the project has given it, if now is their time. */
function hintOf(element: Speaker): string {
  const { hint, hintCut = '' } = element.dataset
  /* The same words as on the element itself are needed only while they are cut. */
  if (hint !== undefined && hint !== element.textContent?.trim()) return hint
  const words = hint ?? hintCut
  return words !== '' && isCut(element) ? words : ''
}

/** What to say of the element now; empty: nothing. */
export function wordsOf(element: Speaker): string {
  const words = hintOf(element)
  return words !== '' || element.dataset.hint !== undefined || isTold(element) ? words : nameOfBare(element)
}

function nearest(target: EventTarget | null, selector: string, says: typeof wordsOf): Speaker | undefined {
  let element = target instanceof Element ? target.closest<Speaker>(selector) : null
  while (element && !isHushed(element)) {
    if (says(element) !== '') return element
    element = element.parentElement?.closest<Speaker>(selector) ?? null
  }
  return undefined
}

/** Who speaks at this place of the page: the nearest one that has something to say. */
export const speakerAt = (target: EventTarget | null): Speaker | undefined => nearest(target, SPEAKING, wordsOf)

/** A press here opens something, though there is no button: a row of a table. The page shows it by the cursor, which a phone has in its styles too. */
function isPressable(target: Element): boolean {
  for (let box: Element | null = target; box && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).cursor === 'pointer') return true
  }
  return false
}

/** Whom a tap asks. One that does something is no question, and a bare icon is known by what it does. */
export function askedBy(target: Element): Speaker | undefined {
  const control = target.closest(`${WORKING}, ${LOCKED}`)
  const isIdle = control ? control.matches(LOCKED) : !isPressable(target)
  return isIdle ? nearest(target, HINTED, hintOf) : undefined
}

export const isLocked = (target: Element): boolean => target.closest(LOCKED) !== null
