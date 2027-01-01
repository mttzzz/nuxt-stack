/* PLACE ON SCREEN: what is clipped, covered, stuck together or gone past the edge. The rules need no knowledge of the project. */

import {
  ancestorsOf,
  clipperOf,
  cutBy,
  heightOf,
  holdersOf,
  isCutter,
  isForeign,
  isScroller,
  isShown,
  isTransparent,
  kindOf,
  labelOf,
  lineCount,
  opacityOf,
  POPUP,
  type Rect,
  type Scene,
  scrollsSideways,
  styleOf,
  type Text,
  TOASTS,
  widthOf,
} from './boxes.ts'

export type Add = (rule: string, element: Element, what: string) => void
export type Rule = (scene: Scene, add: Add) => void

const px = Math.round
const SCROLL_TO: ScrollIntoViewOptions = { block: 'center', inline: 'center', behavior: 'instant' }

const pageWider: Rule = ({ width }, add) => {
  const { scrollWidth } = document.documentElement
  if (scrollWidth <= width + 1) return
  const wide = [...document.body.querySelectorAll('*')].filter(
    (element) => element.getBoundingClientRect().right > width + 1 && !clipperOf(element),
  )
  const names = wide.slice(-2).map(labelOf).join('; ')
  add('страница едет вбок', wide.at(-1) ?? document.body, `содержимое ${scrollWidth} px в окне ${width}: ${names}`)
}

const controlBeyondEdge: Rule = ({ width, controls }, add) => {
  for (const control of controls) {
    if (scrollsSideways(control)) continue
    const { left, right } = control.getBoundingClientRect()
    if (right > width + 1 || left < -1) {
      add('за краем', control, `${px(left)}…${px(right)} при ширине ${width}`)
      continue
    }
    for (const holder of holdersOf(control)) {
      if (!isCutter(styleOf(holder).overflowX)) continue
      const box = holder.getBoundingClientRect()
      if (box.width <= 1 || (left <= box.right - 4 && right >= box.left + 4)) continue
      add('за краем', control, `срезана ${labelOf(holder)}`)
      break
    }
  }
}

const controlOutOfReach: Rule = ({ height, controls }, add) => {
  const root = document.documentElement
  const pageScrolls =
    root.scrollHeight > height + 1 && [root, document.body].every((element) => styleOf(element).overflowY !== 'hidden')
  for (const control of controls) {
    const { top, height: own } = control.getBoundingClientRect()
    const holders = [...holdersOf(control)]
    const scrolls = holders.some(
      (holder) => isScroller(styleOf(holder).overflowY) && holder.scrollHeight > holder.clientHeight + 1,
    )
    if (top > height && !scrolls && !pageScrolls) {
      add('не долистать', control, `верх на ${px(top)} при высоте окна ${height}`)
      continue
    }
    for (const holder of holders) {
      const { overflowY } = styleOf(holder)
      if (isScroller(overflowY)) break
      if (!isCutter(overflowY) || holder.clientHeight <= 1) continue
      if (top + own / 2 <= holder.getBoundingClientRect().bottom) continue
      add('не долистать', control, `срезана ${labelOf(holder)}`)
      break
    }
  }
}

const textCut: Rule = ({ texts }, add) => {
  for (const { element, box } of texts) {
    const holder = clipperOf(element)
    if (!holder || isScroller(styleOf(holder).overflowX)) continue
    const text = box()
    const frame = holder.getBoundingClientRect()
    if (!text.width || frame.width < 2 || frame.height < 2) continue
    if (text.left < frame.left - 2 && holder.scrollLeft === 0) {
      add('текст обрезан', element, `слева на ${px(frame.left - text.left)} px`)
    } else if (
      text.right > frame.right + 2 &&
      ![holder, element].some((node) => styleOf(node).textOverflow === 'ellipsis') &&
      !(Number.parseInt(styleOf(holder).webkitLineClamp, 10) > 0)
    ) {
      add('текст обрезан', element, `на ${px(text.right - frame.right)} px, многоточия нет`)
    }
  }
}

/* A card and a badge have a visible edge: a border, a background or a shadow outline. */
function hasEdge(element: Element): boolean {
  const { borderRightWidth, borderRightStyle, backgroundColor, boxShadow } = styleOf(element)
  return (
    (Number.parseFloat(borderRightWidth) > 0 && borderRightStyle !== 'none') ||
    !isTransparent(backgroundColor) ||
    /\b0px 0px 0px [1-9]/u.test(boxShadow)
  )
}

const textOutOfPlate: Rule = ({ texts }, add) => {
  for (const { element, box } of texts) {
    if (element.closest('td,th') || ['fixed', 'absolute'].includes(styleOf(element).position)) continue
    let plate: Element | null = element
    while (plate && plate !== document.body && !hasEdge(plate) && styleOf(plate).overflowX === 'visible') {
      plate = plate.parentElement
    }
    if (!plate || plate === document.body || styleOf(plate).overflowX !== 'visible') continue
    const frame = plate.getBoundingClientRect()
    const over = box().right - frame.right
    if (frame.width > 20 && over > 2) add('текст вылез из плашки', element, `на ${px(over)} px за ${labelOf(plate)}`)
  }
}

interface Line extends Rect {
  text: Text
}

/* Separate boxes, not adjacent pieces of one line («Петр<mark>ов</mark>»). */
function areApart(first: Element, second: Element): boolean {
  return [first, second].some((element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (node.contains(first) && node.contains(second)) return false
      if (!styleOf(node).display.startsWith('inline')) return true
    }
    return false
  })
}

/* Between words of one line the space may also be inside a piece; for separate boxes it is not visible at the edges. */
function areGlued(left: Text, right: Text): boolean {
  if (areApart(left.element, right.element)) {
    return /[\p{L}\d]$/u.test(left.raw.trim()) && /^[\p{L}\d]/u.test(right.raw.trim())
  }
  return /[а-яё]$/u.test(left.raw) && /^[А-ЯЁ][а-яё]{2}/u.test(right.raw)
}

/* Nothing with a background lies over the element at this point. */
function isSeenAt(element: Element, x: number, y: number): boolean {
  const top = document.elementFromPoint(x, y)
  if (!top) return false
  if (element.contains(top)) return true
  for (let node: Element | null = top; node && !node.contains(element); node = node.parentElement) {
    if (!isTransparent(styleOf(node).backgroundColor)) return false
  }
  return true
}

/* The upper text shows through: it has no background of its own under it, and no third element lies on top. */
function areMixed(first: Text, second: Text, x: number, y: number): boolean {
  const top = document.elementFromPoint(x, y)
  const [one, other] = [first.element, second.element]
  if (!top || !(one.contains(top) || other.contains(top) || (top.contains(one) && top.contains(other)))) return false
  const under = one.contains(top) ? other : one
  for (let node: Element | null = top; node && !node.contains(under); node = node.parentElement) {
    if (!isTransparent(styleOf(node).backgroundColor)) return false
  }
  return true
}

function clashOf(first: Line, second: Line): 'вплотную' | 'внахлёст' | undefined {
  const width = Math.min(first.right, second.right) - Math.max(first.left, second.left)
  const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top)
  const share = height / Math.min(heightOf(first), heightOf(second))
  if (width >= 4) return share >= 0.4 ? 'внахлёст' : undefined
  return width > -1.5 && share > 0.6 ? 'вплотную' : undefined
}

const linesOf = (text: Text, scrolled: boolean): Line[] =>
  cutBy(text.element, text.lines(), { scrolled }).map((rect) => ({ ...rect, text }))

/* First the collision spots across the whole page, ignoring scroll; then each one on screen: only there can you see which is on top. */
const textsClash: Rule = ({ height, texts }, add) => {
  const lines = texts.flatMap((text) => linesOf(text, false)).toSorted((a, b) => a.top - b.top)
  /* One markup, one finding: in a list of a thousand rows three attempts are enough. */
  const tries = new Map<string, number>()

  const judge = (first: Text, second: Text): boolean => {
    first.element.scrollIntoView(SCROLL_TO)
    const [ones, others] = [first, second].map((text) =>
      linesOf(text, true).filter(({ top, bottom }) => top < height && bottom > 0),
    )
    for (const one of ones!) {
      for (const other of others!) {
        const clash = clashOf(one, other)
        const [left, right] = one.left < other.left ? [one, other] : [other, one]
        const y = (Math.max(one.top, other.top) + Math.min(one.bottom, other.bottom)) / 2
        /* Words under a notice or a popup are not next to anything: both sides of the seam have to be seen. */
        if (
          clash === 'вплотную' &&
          areGlued(left.text, right.text) &&
          isSeenAt(left.text.element, left.right - 2, y) &&
          isSeenAt(right.text.element, right.left + 2, y)
        ) {
          add('слова слиплись', left.text.element, `вплотную к «${right.text.raw.trim().slice(0, 30)}»`)
          return true
        }
        const x = (right.left + Math.min(one.right, other.right)) / 2
        if (clash === 'внахлёст' && areMixed(first, second, x, y)) {
          const width = Math.min(one.right, other.right) - right.left
          add('тексты наехали', first.element, `на ${labelOf(second.element)}: ${px(width)} px`)
          return true
        }
      }
    }
    return false
  }

  for (const [index, line] of lines.entries()) {
    for (let next = index + 1; next < lines.length && lines[next]!.top < line.bottom; next += 1) {
      const [first, second] = [line.text, lines[next]!.text]
      if (first.element.contains(second.element) || second.element.contains(first.element)) continue
      if (clashOf(line, lines[next]!) === undefined) continue
      const pair = `${kindOf(first.element)} | ${kindOf(second.element)}`
      const tried = tries.get(pair) ?? 0
      if (tried < 3) tries.set(pair, judge(first, second) ? 3 : tried + 1)
    }
  }
}

/** Kept for a screen reader only: `sr-only` on the element, or on whatever holds it up to the table. */
function isUnseen(element: Element): boolean {
  for (let node: Element | null = element; node && node.tagName !== 'TABLE'; node = node.parentElement) {
    if (styleOf(node).position === 'absolute' && node.clientWidth <= 1) return true
  }
  return false
}

const textOverCell: Rule = ({ texts }, add) => {
  for (const { element, box } of texts) {
    const cell = element.closest('td,th')
    if (!cell) continue
    const over = box().right - cell.getBoundingClientRect().right
    if (over < 2 || isUnseen(cell)) continue
    let isCut = false
    for (let node: Element | null = element; node && node !== cell.parentElement; node = node.parentElement) {
      isCut ||= styleOf(node).overflowX !== 'visible'
    }
    if (!isCut) add('текст на соседней ячейке', element, `заходит на ${px(over)} px`)
  }
}

const CAPTION = 'h1,h2,[role="tab"],button,[data-slot="title"],[data-slot="label"]'
/* In a table and in a select list an ellipsis is legitimate: the full value is visible in the card and in the open list. */
const SHORT_BY_DESIGN = 'td,th,[role="listbox"],[role="combobox"],[aria-haspopup="listbox"]'

/* `overflow` says nothing on an inline element: its words go on past it. */
const clipsItself = (element: Element): boolean => {
  const { display, overflowX } = styleOf(element)
  return display !== 'inline' && overflowX !== 'visible'
}

/* The boxes of the words the element itself may cut. A part that clips its own words (a running line) counts by its box. */
function* wordBoxes(element: Element): Generator<Rect> {
  const range = document.createRange()
  for (const child of element.childNodes) {
    if (child instanceof globalThis.Text) {
      range.selectNodeContents(child)
      yield* range.getClientRects()
    } else if (child instanceof Element && !isForeign(child)) {
      if (!clipsItself(child)) yield* wordBoxes(child)
      else if (child.textContent?.trim()) yield child.getBoundingClientRect()
    }
  }
}

/* The room for the words of the element, and how far they go past it. `scrollWidth` would also count what is drawn over them:
   a veil, a badge. */
function wordsIn(element: Element): { room: number; over: number } {
  const box = element.getBoundingClientRect()
  const style = styleOf(element)
  const left = box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft)
  const right = box.right - Number.parseFloat(style.borderRightWidth) - Number.parseFloat(style.paddingRight)
  let over = 0
  for (const rect of wordBoxes(element)) over = Math.max(over, rect.right - right, left - rect.left)
  return { room: right - left, over }
}

const captionTruncated: Rule = ({ texts }, add) => {
  for (const caption of document.querySelectorAll(CAPTION)) {
    if (!isShown(caption) || caption.closest(SHORT_BY_DESIGN)) continue
    if (caption.parentElement?.closest('h1,h2,[role="tab"],button')) continue
    const cut = [caption, ...caption.querySelectorAll('*')].find((element) => {
      const { textOverflow, overflowX, position } = styleOf(element)
      /* A caption kept for a screen reader only. */
      if (position === 'absolute' && element.clientWidth <= 1) return false
      if (isForeign(element)) return false
      return textOverflow === 'ellipsis' && overflowX !== 'visible' && wordsIn(element).over > 2
    })
    /* A list row or a card made of several texts is not a caption. */
    if (!cut?.textContent?.trim() || texts.filter(({ element }) => caption.contains(element)).length > 2) continue
    /* The whole of it is a hover away: the second is the trigger of a `UTooltip`. */
    if (cut.closest('[title],[data-grace-area-trigger]')) continue
    const { room, over } = wordsIn(cut)
    add('подпись усечена', caption, `видно ${px(room)} из ${px(room + over)} px`)
  }
}

/* The text as it is drawn: `text-transform` changes its width, and the canvas does not know of it. */
function drawnWidth(canvas: CanvasRenderingContext2D, text: string, style: CSSStyleDeclaration): number {
  const { fontStyle, fontWeight, fontSize, fontFamily, letterSpacing, textTransform } = style
  const drawn =
    textTransform === 'uppercase'
      ? text.toLocaleUpperCase()
      : textTransform === 'lowercase'
        ? text.toLocaleLowerCase()
        : textTransform === 'capitalize'
          ? text.replaceAll(/(?<!\p{L})\p{L}/gu, (letter) => letter.toLocaleUpperCase())
          : text
  /* Not the computed `font`: it is empty as soon as the digits are tabular. */
  canvas.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`
  return canvas.measureText(drawn).width + (Number.parseFloat(letterSpacing) || 0) * drawn.length
}

/** A field tells what to type by its hint, and no scrolling brings back the end of one that did not fit. Of the walk alone, not of every e2e test. */
export const hintCut: Rule = (_, add) => {
  let canvas: CanvasRenderingContext2D | null | undefined
  for (const field of document.querySelectorAll<HTMLInputElement>('input:placeholder-shown')) {
    const hint = field.placeholder.trim()
    if (!hint || !isShown(field) || opacityOf(field) < 0.1) continue
    const style = getComputedStyle(field, '::placeholder')
    /* A hint that is there for `:placeholder-shown` only: a label lies in its place. */
    if (isTransparent(style.color) || Number(style.opacity) < 0.1) continue
    canvas ??= document.createElement('canvas').getContext('2d')
    if (!canvas) return
    const { paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = styleOf(field)
    /* Not `clientWidth`: Chromium gives that of an `<input>` without the paddings. */
    const room = [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth].reduce(
      (left, side) => left - Number.parseFloat(side),
      field.getBoundingClientRect().width,
    )
    const need = drawnWidth(canvas, hint, style)
    if (need > room + 1) add('подсказка обрезана', field, `видно ${px(Math.max(room, 0))} из ${px(need)} px: «${hint}»`)
  }
}

/* Header buttons have squeezed the title to zero or to a couple of letters. */
const titleLost: Rule = (_, add) => {
  for (const title of document.querySelectorAll('h1')) {
    const text = title.textContent?.trim() ?? ''
    if (text.length < 4 || title.closest('.sr-only,[aria-hidden="true"]')) continue
    if (styleOf(title).visibility === 'hidden' || (styleOf(title).position === 'absolute' && title.clientWidth <= 1))
      continue
    const range = document.createRange()
    range.selectNodeContents(title)
    const total = (rects: Iterable<Rect>): number => [...rects].reduce((sum, rect) => sum + widthOf(rect), 0)
    const full = total(range.getClientRects())
    const seen = total(cutBy(title, range.getClientRects(), { scrolled: false }))
    if (full > 0 && seen < 24) add('заголовок пропал', title, `видно ${px(seen)} из ${px(full)} px`)
  }
}

const wordsInColumn: Rule = ({ texts }, add) => {
  for (const text of texts) {
    const value = text.raw.trim()
    if (value.split(/\s+/u).length < 3) continue
    const lines = lineCount(text)
    if (lines >= 3 && value.length / lines <= 10) {
      add('слова столбиком', text.element, `${lines} строк по ${px(value.length / lines)} знаков`)
    }
  }
}

const seenUnderMouseOnly: Rule = ({ touch, controls }, add) => {
  if (!touch) return
  for (const control of controls) {
    if (opacityOf(control) >= 0.1 || styleOf(control).pointerEvents === 'none') continue
    if (control.matches('input') && control.closest('label')) continue
    add('видно только под мышью', control, 'прозрачна, а навести на телефоне нечем')
  }
}

const ICON = 'svg,img,[class*="iconify"]'
const overlapOf = (one: Rect, other: Rect): number => Math.min(one.right, other.right) - Math.max(one.left, other.left)

const iconOverFieldText: Rule = ({ controls }, add) => {
  for (const field of controls) {
    if (
      !field.matches('textarea,input:not([type="checkbox"],[type="radio"],[type="range"],[type="file"],[type="color"])')
    )
      continue
    const { left, right, top, bottom } = field.getBoundingClientRect()
    const { paddingLeft, paddingRight, paddingTop, paddingBottom } = styleOf(field)
    /* A text that does not fit scrolls over the padding too: a line left free for a counter is free only until then. */
    const isLong = field.scrollHeight > field.clientHeight + 1
    const inside = {
      left: left + Number.parseFloat(paddingLeft),
      right: right - Number.parseFloat(paddingRight),
      top: isLong ? top : top + Number.parseFloat(paddingTop),
      bottom: isLong ? bottom : bottom - Number.parseFloat(paddingBottom),
    }
    if (widthOf(inside) < 20) continue
    for (const neighbour of field.parentElement!.children) {
      if (neighbour === field || neighbour.contains(field) || !isShown(neighbour)) continue
      if (styleOf(neighbour).position !== 'absolute') continue
      const icon = [...neighbour.querySelectorAll(`button,${ICON}`), neighbour].find(
        (element) => isShown(element) && element.getBoundingClientRect().width < 60,
      )
      const box = icon?.getBoundingClientRect()
      if (!box || overlapOf(box, inside) <= 3 || box.bottom <= inside.top + 3 || box.top >= inside.bottom - 3) continue
      add('значок на тексте', field, `заходит на ${px(overlapOf(box, inside))} px`)
      break
    }
  }
}

const iconOverLabel: Rule = ({ controls, texts }, add) => {
  const withIcons = new Map<Element, Element[]>(
    controls
      .filter((control) => !control.matches('input,textarea,select'))
      .map((control): [Element, Element[]] => [control, [...control.querySelectorAll(ICON)].filter(isShown)])
      .filter(([, icons]) => icons.length > 0),
  )
  /* The texts of each control are gathered in one pass: asking every control about every text is slow on a long table. */
  const labels = new Map<Element, Text[]>()
  for (const text of texts) {
    for (let node: Element | null = text.element; node; node = node.parentElement) {
      if (!withIcons.has(node)) continue
      const own = labels.get(node)
      if (own) own.push(text)
      else labels.set(node, [text])
    }
  }
  for (const [control, icons] of withIcons) {
    const over = (labels.get(control) ?? [])
      .flatMap(({ element, box }) => {
        const [text] = cutBy(element, [box()], { scrolled: false })
        return text === undefined
          ? []
          : icons
              .filter((icon) => !icon.contains(element))
              .map((icon) => icon.getBoundingClientRect())
              .filter((icon) => icon.bottom > text.top + 3 && icon.top < text.bottom - 3)
              .map((icon) => overlapOf(icon, text))
      })
      .find((width) => width > 2)
    if (over !== undefined) add('значок на тексте', control, `заходит на ${px(over)} px`)
  }
}

/** Opened on top of the page: everything under it is covered legitimately. */
function openedOver(): Element | undefined {
  return [...document.querySelectorAll(POPUP)].findLast(
    (popup) =>
      isShown(popup) &&
      [popup, ...ancestorsOf(popup)].some((element) => ['fixed', 'absolute'].includes(styleOf(element).position)),
  )
}

/** The hints of what has opened; without it those of the page. */
export const openedHintCut: Rule = (scene, add) => {
  const over = openedOver()
  hintCut(scene, (rule, field, what) => {
    if (over === undefined || over.contains(field)) add(rule, field, what)
  })
}

const controlCovered: Rule = ({ width, height, toasts, controls }, add) => {
  const over = openedOver()
  const byKind = Map.groupBy(
    controls.filter(
      (control) =>
        (!over || over.contains(control)) &&
        !control.closest('label') &&
        styleOf(control).pointerEvents !== 'none' &&
        opacityOf(control) >= 0.1,
    ),
    kindOf,
  )
  /* In the middle of a scroll area identical rows are all alike; the first and last ones may differ. */
  const checked = [...byKind.values()].flatMap((same) =>
    same.length > 6 ? [...same.slice(0, 3), ...same.slice(-3)] : same,
  )
  const blamed = new Set<Element>()
  for (const control of checked) {
    const coverOf = (): Element | undefined => {
      const box = control.getBoundingClientRect()
      const x = Math.min(Math.max(box.left + box.width / 2, 1), width - 1)
      const y = box.top + box.height / 2
      if (y < 0 || y > height || box.left > width || box.right < 0) return undefined
      const top = document.elementFromPoint(x, y)
      const isOwn = !top || control.contains(top) || top.contains(control) || top.closest('label')?.contains(control)
      return isOwn || (!toasts && top.closest(TOASTS)) ? undefined : top
    }
    /* A sticky header legitimately covers a row in a scroll area as long as the row can be brought to the middle. */
    control.scrollIntoView(SCROLL_TO)
    let cover = coverOf()
    /* A column pinned on one side leaves the other free: a person scrolls sideways. */
    for (const inline of ['end', 'start'] as const) {
      if (!cover) break
      control.scrollIntoView({ ...SCROLL_TO, inline })
      cover = coverOf()
    }
    if (!cover) continue
    let held: Element | null = cover
    while (held && held !== document.body && !['sticky', 'fixed'].includes(styleOf(held).position)) {
      held = held.parentElement
    }
    if (!held || held === document.body || held.contains(control)) {
      add('накрыто', control, `сверху ${labelOf(cover)}`)
    } else if (!blamed.has(held)) {
      blamed.add(held)
      const { width: w, height: h } = held.getBoundingClientRect()
      add('закреплённое закрыло', held, `${px(w)}×${px(h)} px поверх, например, ${labelOf(control)}`)
    }
  }
}

/** A button caption on two lines: at all widths it is by design, at only some it is breakage. The pass over the widths decides. */
export const captionTorn: Rule = ({ controls, texts }, add) => {
  for (const control of controls) {
    if (!control.matches('button,a,[role="tab"]')) continue
    if (control.closest('td,th,li,[role="listbox"],[role="menu"]')) continue
    const caption = control.innerText.trim()
    if (caption.length < 4 || caption.length > 28 || caption.includes('\n')) continue
    const text = texts.find(({ element }) => control.contains(element))
    if (text && lineCount(text) > 1) add('подпись порвана', control, `${caption.length} знаков в две строки`)
  }
}

export const LAYOUT: Rule[] = [
  pageWider,
  controlBeyondEdge,
  controlOutOfReach,
  textCut,
  textOutOfPlate,
  textOverCell,
  captionTruncated,
  titleLost,
  wordsInColumn,
  seenUnderMouseOnly,
  iconOverFieldText,
  iconOverLabel,
  /* They scroll the page, so they go last. */
  textsClash,
  controlCovered,
]
