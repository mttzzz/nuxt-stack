/* WHAT ONLY A REAL PHONE SHOWS: the areas of the system, a page that moves, the keyboard. The rules ask the page, and what lies outside of it
   (where the keyboard begins, how round the screen is) is told by whoever holds the device. */

import type { Edges, Finding, HeldScreen, Landmark, PageApi } from './api.ts'
import {
  ancestorsOf,
  cutBy,
  findingOn,
  holdersOf,
  isForeign,
  isScroller,
  isShown,
  keepingScroll,
  kindOf,
  POPUP,
  type Rect,
  sceneOf,
  scrollsSideways,
  styleOf,
  TOASTS,
} from './boxes.ts'

const px = Math.round

/** The areas of the system over the page. */
function systemAreas(): Edges {
  const probe = document.body.appendChild(document.createElement('div'))
  probe.style.cssText =
    'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(probe)
  const [top, right, bottom, left] = [paddingTop, paddingRight, paddingBottom, paddingLeft].map(Number.parseFloat)
  probe.remove()
  return { top: top!, right: right!, bottom: bottom!, left: left! }
}

/** Fixed over the whole window: a shell with scroll areas of its own, whose page has nowhere to go. */
function shellOf(): Element | undefined {
  const middle = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
  if (!middle) return undefined
  return [middle, ...ancestorsOf(middle)].findLast((element) => {
    const { width, height } = element.getBoundingClientRect()
    return (
      styleOf(element).position === 'fixed' &&
      width >= innerWidth * 0.9 &&
      height >= innerHeight * 0.8 &&
      !element.matches(POPUP) &&
      !element.matches('[data-slot="overlay"]')
    )
  })
}

/* iOS counts boxes from the page as the keyboard has shifted it, fixed ones too: what is seen begins here. */
const seenFrom = (): number => visualViewport!.pageTop - scrollY

export const held: PageApi['held'] = (): HeldScreen => {
  const view = visualViewport!
  const { scrollHeight, clientHeight } = document.documentElement
  return {
    width: innerWidth,
    height: clientHeight,
    documentHeight: scrollHeight,
    scrollY,
    view: { top: seenFrom(), height: view.height, scale: view.scale },
    areas: systemAreas(),
    isShell: shellOf() !== undefined,
  }
}

const HEADER = 'header,[data-slot="root"][class*="--ui-header-height"]'

/** The header at the top of the window that stays there when the page scrolls. */
const pinnedHeader = (): Element | undefined =>
  [...document.querySelectorAll(HEADER)].find((header) => {
    const { top, width } = header.getBoundingClientRect()
    return (
      isShown(header) &&
      width > innerWidth * 0.4 &&
      Math.abs(top - seenFrom()) < 80 &&
      [header, ...ancestorsOf(header)].some((element) => ['fixed', 'sticky'].includes(styleOf(element).position))
    )
  })

export const header: PageApi['header'] = () => {
  const pinned = pinnedHeader()
  return pinned && kindOf(pinned)
}

export const grip: PageApi['grip'] = () => {
  const pinned = pinnedHeader()
  if (!pinned) return undefined
  const { left, right, top, bottom } = pinned.getBoundingClientRect()
  /* Not a control: a finger that presses one and moves would drag it. */
  for (const share of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const [x, y] = [left + (right - left) * share, (top + bottom) / 2]
    const under = document.elementFromPoint(x, y)
    if (under && pinned.contains(under) && !under.closest('a,button,input,[role="button"],[role="tab"]'))
      return { x, y }
  }
  return { x: (left + right) / 2, y: (top + bottom) / 2 }
}

export const moved: PageApi['moved'] = () => {
  const shell = shellOf() ?? document.body
  return Math.max(Math.abs(scrollY), Math.abs(shell.getBoundingClientRect().top - seenFrom()))
}

const STILL = 'страницу можно сдвинуть'

export const unstill: PageApi['unstill'] = () => {
  const { scrollHeight, clientHeight } = document.documentElement
  const shell = shellOf()
  if (!shell || scrollHeight <= clientHeight + 1) return []
  const tail = [...document.body.querySelectorAll('*')].findLast(
    (element) =>
      !shell.contains(element) &&
      isShown(element) &&
      styleOf(element).position !== 'fixed' &&
      element.getBoundingClientRect().bottom + scrollY > clientHeight + 1,
  )
  return [
    findingOn(
      STILL,
      tail ?? document.body,
      `документ ${String(scrollHeight)} px в окне ${String(clientHeight)}, хотя страница стоит в оболочке`,
    ),
  ]
}

/* Scrolled to the end, what is still under an edge stays there; what is only on its way under it is not held against the page. */
function toEnds(): void {
  for (const box of [document.documentElement, ...document.querySelectorAll('body *')]) {
    const isPage = box === document.documentElement
    if (box.scrollHeight <= box.clientHeight + 1 || !(isPage || isScroller(styleOf(box).overflowY))) continue
    box.scrollTo({ top: box.scrollHeight, behavior: 'instant' })
  }
}

/** Seen at its middle: not cut, not under another. */
function isOnTop(element: Element, { left, top, right, bottom }: Rect): boolean {
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
  return hit !== null && (element.contains(hit) || hit.contains(element))
}

/* A few points under an edge are the air of a line, not its letters. */
const AIR = 4
/** The bar at the bottom and the air around it, from the edge of the screen: the area the system gives it is half as tall again. */
const BAR = 16
const PICTURE = 'svg,img,[class*="iconify"]'

export const underEdges: PageApi['underEdges'] = ({ above, screen, radius }) => {
  const found = new Map<string, Finding>()
  const areas = systemAreas()
  const { scale } = visualViewport!
  if (scale !== 1) return []
  /* The areas lie over the page only where it reaches under them. */
  const edges = { top: areas.top, left: areas.left, right: innerWidth - areas.right }

  function judge(element: Element, box: Rect, isAtEnd: boolean): void {
    /* A notice comes and goes over the edge. */
    if (
      isForeign(element) ||
      element.closest(TOASTS) ||
      box.bottom < 0 ||
      box.top > innerHeight ||
      !isOnTop(element, box)
    )
      return
    const say = (where: string, depth: number): void => {
      const kind = kindOf(element)
      if (!found.has(kind)) found.set(kind, findingOn('под краем экрана', element, `${where}: ${String(px(depth))} px`))
    }
    if (!scrollsSideways(element)) {
      if (areas.left > 0 && box.left < edges.left - AIR)
        return say('слева, под вырезом и скруглением', edges.left - box.left)
      if (areas.right > 0 && box.right > edges.right + AIR)
        return say('справа, под вырезом и скруглением', box.right - edges.right)
    }
    if (!isAtEnd && areas.top > 0 && box.top < edges.top - AIR) return say('под строкой состояния', edges.top - box.top)
    if (isAtEnd && areas.bottom > 0 && box.bottom > innerHeight - BAR + AIR)
      return say('под полосой «Домой»', box.bottom - innerHeight + BAR)
    /* The corners of the screen are round where no area says so: at the bottom of an iPad, say. */
    for (const x of [box.left + 1, box.right - 1]) {
      for (const y of [box.top + AIR, box.bottom - AIR]) {
        /* At the lower corners stands what is there at the end, at the upper ones what is there at the beginning: the rest passes by. */
        if (y > innerHeight / 2 !== isAtEnd) continue
        const [across, along] = [Math.min(x, screen.width - x), Math.min(y + above, screen.height - y - above)]
        if (across >= radius || along >= radius) continue
        const past = Math.hypot(radius - across, radius - along) - radius
        if (past > 1) return say('под скруглённым углом', past)
      }
    }
  }
  function look(isAtEnd: boolean): void {
    const { texts } = sceneOf({ toasts: false })
    for (const { element, lines } of texts) {
      for (const box of cutBy(element, lines(), { scrolled: true })) judge(element, box, isAtEnd)
    }
    for (const picture of document.querySelectorAll(PICTURE)) {
      if (!isShown(picture)) continue
      for (const box of cutBy(picture, [picture.getBoundingClientRect()], { scrolled: true }))
        if (box.right - box.left < 80) judge(picture, box, isAtEnd)
    }
  }
  keepingScroll(() => {
    look(false)
    toEnds()
    look(true)
  })
  return [...found.values()]
}

const isInShell = (element: Element): boolean =>
  [element, ...ancestorsOf(element)].some((one) => styleOf(one).position === 'fixed')

const TYPED =
  'textarea,input:not([type="checkbox"],[type="radio"],[type="file"],[type="button"],[type="submit"],[type="range"]),[contenteditable="true"]'

export const uninvited: PageApi['uninvited'] = () => {
  const field = document.activeElement
  if (!field?.matches(TYPED) || field.matches('[readonly],[inputmode="none"]')) return []
  return [findingOn('фокус в поле без нажатия', field, 'страница открылась сразу с клавиатурой')]
}

/** What holds the page together: if it stands where it stood, so does the rest. */
const PILLARS = `${HEADER},footer,main,nav,aside,[data-slot="body"],[data-slot="footer"],[id^="dashboard-"],[role="tablist"],table,form`

/** What a form says of a field that was left empty: it makes room for the words, and that is no broken page. */
const COMPLAINTS = '[data-slot="error"]'

export const landmarks: PageApi['landmarks'] = () => {
  const complaints = [...document.querySelectorAll<HTMLElement>(COMPLAINTS)]
  const displays = complaints.map(({ style }) => style.display)
  for (const { style } of complaints) style.display = 'none'
  const marks = pillars()
  for (const [index, { style }] of complaints.entries()) style.display = displays[index]!
  return marks
}

function pillars(): Landmark[] {
  const from = seenFrom()
  const marks: Landmark[] = []
  for (const element of document.querySelectorAll(PILLARS)) {
    if (!isShown(element) || isForeign(element)) continue
    const { left, top, width, height } = element.getBoundingClientRect()
    /* Where it stands in what it scrolls with: a field brought into view has not broken the page. */
    let scrolled = isInShell(element) ? 0 : scrollY
    for (const holder of holdersOf(element)) if (isScroller(styleOf(holder).overflowY)) scrolled += holder.scrollTop
    /* What sticks goes along with the page only until it sticks: of it only the size is compared. */
    const isSticky = [element, ...ancestorsOf(element)].some((one) => styleOf(one).position === 'sticky')
    const y = isSticky ? 0 : top - from + scrolled
    marks.push({ kind: kindOf(element), box: [left, y, width, height].map(px) as Landmark['box'] })
    if (marks.length === 60) break
  }
  return marks
}

/** The button that sends what is typed in the field: of its form, or the last one at the foot of its window. */
function sendButtonOf(field: Element): Element | undefined {
  /* Neither has to lie inside its form. */
  const form = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.form : null
  const own = [...(form?.elements ?? [])].filter((one) => one instanceof HTMLButtonElement && one.type === 'submit')
  const foot = [...(field.closest(POPUP)?.querySelectorAll('[data-slot="footer"] button') ?? [])]
  return [...foot, ...own].findLast(isShown)
}

/* Counted, not tried: a scroll here would take the page from where the phone has put it. A page that is not held can always be moved. */
function isStuckBelow(element: Element, bottom: number): boolean {
  let room = 0
  let isHeld = styleOf(element).position === 'fixed'
  for (const holder of holdersOf(element)) {
    if (isHeld) break
    if (isScroller(styleOf(holder).overflowY)) room += holder.scrollHeight - holder.clientHeight - holder.scrollTop
    isHeld = styleOf(holder).position === 'fixed'
  }
  return isHeld && element.getBoundingClientRect().bottom - room > bottom + 1
}

/** With less than this left by the keyboard, a phone held sideways in a browser, a page can show the field and nothing else. */
const LEAST_FOR_HEADER = 160
/** A shell that guesses the height of the keys leaves less than this over them. */
const MOST_BLANK = 80

export const typing: PageApi['typing'] = (bottom, usualHeader) => {
  const field = document.activeElement
  if (!field?.matches(TYPED)) return []
  const found: Finding[] = []
  const top = seenFrom()
  const range = `видно ${String(px(top))}…${String(px(bottom))}`
  const spanOf = (element: Element): string => {
    const box = element.getBoundingClientRect()
    return `${String(px(box.top))}…${String(px(box.bottom))}`
  }

  const own = field.getBoundingClientRect()
  const shown = Math.min(own.bottom, bottom) - Math.max(own.top, top)
  /* One that will not fit entirely shows what it can: three lines of a tall field are enough. */
  const isSeen =
    shown >= own.height - AIR || (own.height > (bottom - top) * 0.6 && shown > Math.min(60, (bottom - top) * 0.6))
  /* Safari held sideways may leave less than a line: what is seen then is up to the phone. */
  const hasRoom = bottom - top > own.height + 8 || bottom - top > 60
  if (!isSeen && hasRoom) found.push(findingOn('поле под клавиатурой', field, `поле на ${spanOf(field)}, ${range}`))

  const opened = field.closest(POPUP) ?? undefined
  const isRoomy = bottom - top >= LEAST_FOR_HEADER
  const pinned = opened ? undefined : pinnedHeader()
  if (isRoomy && usualHeader && !opened && !pinned) {
    const gone = [...document.querySelectorAll(HEADER)].find(
      (element) => isShown(element) && kindOf(element) === usualHeader,
    )
    if (gone) found.push(findingOn('шапка уехала за экран', gone, `шапка на ${spanOf(gone)}, ${range}`))
  } else if (isRoomy && pinned && pinned.getBoundingClientRect().top < top - 1) {
    found.push(findingOn('шапка уехала за экран', pinned, `шапка на ${spanOf(pinned)}, ${range}`))
  }

  const shell = opened
    ? undefined
    : ancestorsOf(field).findLast(
        (element) => styleOf(element).position === 'fixed' && element.getBoundingClientRect().width >= innerWidth * 0.9,
      )
  if (shell && bottom - shell.getBoundingClientRect().bottom > MOST_BLANK)
    found.push(findingOn('пусто над клавиатурой', shell, `страница на ${spanOf(shell)}, ${range}`))

  const window = opened && (opened.closest('[data-slot="content"]') ?? opened)
  if (window) {
    const box = window.getBoundingClientRect()
    if (box.top < top - 1 || box.bottom > bottom + 1)
      found.push(findingOn('окно срезано клавиатурой', window, `окно на ${spanOf(window)}, ${range}`))
  }

  const button = sendButtonOf(field)
  if (button && isStuckBelow(button, bottom))
    found.push(
      findingOn('кнопка отправки под клавиатурой', button, `кнопка на ${spanOf(button)}, ${range}, и не долистать`),
    )
  return found
}
