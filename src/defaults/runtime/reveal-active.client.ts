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
  document.addEventListener('animationstart', ({ animationName, target }) => {
    if (animationName !== 'nuxt-stack-active' || !(target instanceof HTMLElement)) return
    const list = target.parentElement!
    const place = reveal(list, target)
    /* A web font that comes later makes the labels wider. A list the person has moved meanwhile stays where it is. */
    void document.fonts.ready.then(() => list.scrollLeft === place && reveal(list, target))
  })
})
