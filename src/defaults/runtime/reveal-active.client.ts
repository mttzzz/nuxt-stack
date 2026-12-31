import { defineNuxtPlugin } from 'nuxt/app'

/** Brings an item of a sideways list into view and says where the list stands now. */
function reveal(list: HTMLElement, target: HTMLElement): number {
  /* Only the list moves, the page does not. The scroll padding leaves room for the focus ring and for the neighbours. */
  const { left, right } = list.getBoundingClientRect()
  const item = target.getBoundingClientRect()
  const room = Number.parseFloat(getComputedStyle(list).scrollPaddingLeft)
  /* Rounded outwards: a scroll offset is whole in Safari, and a fraction would stay past the edge. */
  list.scrollLeft +=
    Math.min(0, Math.floor(item.left - left - room)) || Math.max(0, Math.ceil(item.right - right + room))
  return list.scrollLeft
}

/** At which edges a row hides tabs, for the fade in `reveal-active.css`. */
function tellEdges(row: Element): void {
  row.toggleAttribute('data-more-left', row.scrollLeft > 1)
  row.toggleAttribute('data-more-right', row.scrollWidth - row.clientWidth - row.scrollLeft > 1)
}

/* What a row hides changes with its place, with its labels and with a tab that comes or goes. */
function watchEdges(): (row: Element) => void {
  const rows = new WeakSet<Element>()
  const sizes = new ResizeObserver((entries) => {
    for (const row of new Set(entries.map(({ target }) => (rows.has(target) ? target : target.parentElement))))
      if (row) tellEdges(row)
  })
  /* A new tab is told by its size, Safari says nothing of one that has gone. */
  const tabs = new MutationObserver((changes) => {
    for (const { target, addedNodes } of changes) {
      for (const tab of addedNodes) if (tab instanceof Element) sizes.observe(tab)
      if (target instanceof Element) tellEdges(target)
    }
  })
  document.addEventListener(
    'scroll',
    ({ target }) => {
      if (target instanceof Element && rows.has(target)) tellEdges(target)
    },
    { capture: true, passive: true },
  )
  return (row) => {
    if (rows.has(row)) return
    rows.add(row)
    for (const part of [row, ...row.children]) sizes.observe(part)
    tabs.observe(row, { childList: true })
  }
}

/* A horizontal tab or step that becomes active past the edge, or in the fade there, is brought out. The browser itself does it only as the row
   appears, and Safari and Firefox not even then. The factory theme starts an animation on the active one, so tabs drawn late or in a dialog are
   covered too. */
export default defineNuxtPlugin(() => {
  const watch = watchEdges()
  const shown = new WeakMap<Element, { target: HTMLElement; place: number }>()
  /* A web font that lands later makes the labels wider, the active one among them. The events of `document.fonts` miss some of that in
     Safari. A list the person has moved meanwhile stays where it is. */
  const resized = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const list = target.parentElement
      const last = list === null ? undefined : shown.get(list)
      if (list !== null && last?.target === target && list.scrollLeft === last.place)
        last.place = reveal(list, last.target)
    }
  })
  document.addEventListener('animationstart', ({ animationName, target }) => {
    if (animationName !== 'nuxt-stack-active' || !(target instanceof HTMLElement)) return
    const list = target.parentElement!
    if (list.classList.contains('nuxt-stack-tabs')) watch(list)
    const last = shown.get(list)
    if (last !== undefined) resized.unobserve(last.target)
    shown.set(list, { target, place: reveal(list, target) })
    resized.observe(target)
  })
})
