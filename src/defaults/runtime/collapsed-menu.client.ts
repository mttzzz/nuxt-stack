import { defineNuxtPlugin } from 'nuxt/app'

/* A group of a collapsed `UNavigationMenu` opens its pages in a popover, and Nuxt UI leaves it lying over the page that was chosen. Escape is
   what closes the top layer in reka, whatever it is, and gives the focus back. Said to the window alone, the page's own fields do not hear it. */
export default defineNuxtPlugin(() => {
  document.addEventListener('click', ({ target }) => {
    if (!(target instanceof Element) || target.closest('[role=dialog] [data-slot=childLink]') === null) return
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })
})
