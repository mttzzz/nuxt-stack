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

/* Safari and Firefox know no `scroll-initial-target`: a horizontal tab or step that is active past the edge is shown as it appears. The factory
   theme starts an animation on the active one, so tabs drawn late or in a dialog are covered too. */
export default defineNuxtPlugin(() => {
  if (CSS.supports('scroll-initial-target', 'nearest')) return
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
    const last = shown.get(list)
    if (last !== undefined) resized.unobserve(last.target)
    shown.set(list, { target, place: reveal(list, target) })
    resized.observe(target)
  })
})
