import { defineNuxtPlugin } from 'nuxt/app'

/* Safari and Firefox know no `scroll-initial-target`: a horizontal tab or step that is active past the edge is shown as it appears. The factory
   theme starts an animation on the active one, so tabs drawn late or in a dialog are covered too. */
export default defineNuxtPlugin(() => {
  if (CSS.supports('scroll-initial-target', 'nearest')) return
  document.addEventListener('animationstart', ({ animationName, target }) => {
    if (animationName !== 'nuxt-stack-active' || !(target instanceof HTMLElement)) return
    /* The list of tabs or the header of steps: only it moves, the page does not. The scroll padding leaves room for the focus ring and for the
       neighbours. */
    const list = target.parentElement!
    const { left, right } = list.getBoundingClientRect()
    const item = target.getBoundingClientRect()
    const room = Number.parseFloat(getComputedStyle(list).scrollPaddingLeft)
    /* Rounded outwards: a scroll offset is whole in Safari, and a fraction would stay past the edge. */
    list.scrollLeft +=
      Math.min(0, Math.floor(item.left - left - room)) || Math.max(0, Math.ceil(item.right - right + room))
  })
})
