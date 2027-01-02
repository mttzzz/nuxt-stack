/* WHO SPEAKS. An icon without a word beside it says its name; `data-hint` says something of its own on anything. The inspection of pages asks the
   same questions, so there is no Vue here. */

/** What is pressed. */
export const CONTROL = 'button, a, [role="button"]'
const SPEAKING = `[data-hint], ${CONTROL}, [role="img"][aria-label]`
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

const isCut = (element: Element): boolean =>
  [element, ...element.querySelectorAll('*')].some(
    (box) => box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1,
  )

/** What to say of the element now; empty: nothing. */
export function wordsOf(element: Speaker): string {
  const { hint } = element.dataset
  if (hint === undefined) return isTold(element) ? '' : nameOfBare(element)
  /* The same words as on the element itself are needed only while they are cut. */
  return hint === element.textContent?.trim() && !isCut(element) ? '' : hint
}

/** Who speaks at this place of the page: the nearest one that has something to say. */
export function speakerAt(target: EventTarget | null): Speaker | undefined {
  let element = target instanceof Element ? target.closest<Speaker>(SPEAKING) : null
  while (element && !isHushed(element)) {
    if (wordsOf(element) !== '') return element
    element = element.parentElement?.closest<Speaker>(SPEAKING) ?? null
  }
  return undefined
}
