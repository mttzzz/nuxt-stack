import { defineNuxtPlugin } from 'nuxt/app'

/* A press takes the focus from the field, the field is checked again, and its line of an error comes or goes while the button of the mouse is
   still down. What stood under the line moves, the release falls beside the button, and the browser makes no `click` of it: the first press on
   «Сохранить» is lost. A finger has no such moment: its blur, release and click come at once. */
const STILL_PX = 4
const FIELD = 'input, textarea, [contenteditable]'

export default defineNuxtPlugin(() => {
  document.addEventListener(
    'pointerdown',
    ({ target, button: key, pointerType, clientX, clientY }) => {
      const button = target instanceof Element ? target.closest('button') : null
      if (key !== 0 || pointerType === 'touch' || !button || !document.activeElement?.matches(FIELD)) return
      const { top, left } = button.getBoundingClientRect()
      document.addEventListener(
        'pointerup',
        (up) => {
          if (up.target instanceof Node && button.contains(up.target)) return
          const now = button.getBoundingClientRect()
          const isStill = Math.hypot(up.clientX - clientX, up.clientY - clientY) < STILL_PX
          const hasSlid = now.top !== top || now.left !== left
          /* A button that is gone or locked by now takes no `click()`. */
          if (isStill && hasSlid && button.isConnected) button.click()
        },
        { capture: true, once: true },
      )
    },
    true,
  )
})
