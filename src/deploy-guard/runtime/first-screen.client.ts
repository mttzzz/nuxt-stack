import { defineNuxtPlugin } from 'nuxt/app'

import { loadState } from './load-state.ts'

/* LINK PREFETCH WAITS FOR THE FIRST SCREEN. The menu appears together with it, and Nuxt would immediately
   start on the code of all sections while the page's own data is still loading. By this deadline the data
   has usually arrived, and a click waits for nothing. */
const FIRST_SCREEN_MS = 3000
/* A page still at work by then is not disturbed, but a tab that is never idle does not wait for ever. */
const IDLE_WAIT_MS = 2000

/* The plugin is not everywhere: neither in `nuxt dev` nor with `deployGuard: false`. */
let isAwaited = false
let isShown = false
let show: () => void
const shown = new Promise<void>((resolve) => {
  show = resolve
})

let draw: () => void
/** The page has been drawn for the first time, with or without its data. */
export const firstDrawn = new Promise<void>((resolve) => {
  draw = resolve
})

/** `undefined`: nothing to wait for. */
export const firstScreen = (): Promise<void> | undefined => (isAwaited && !isShown ? shown : undefined)

function start(): void {
  isShown = true
  show()
}

/* `pre`: ahead of Nuxt itself, which on this hook starts on the page's layout and middleware. */
export default defineNuxtPlugin({
  enforce: 'pre',
  setup(nuxtApp) {
    isAwaited = true
    nuxtApp.hook('link:prefetch', firstScreen)
    nuxtApp.hook('app:mounted', () => {
      draw()
      setTimeout(() => {
        /* Safari does not tell when a tab is idle. */
        if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: IDLE_WAIT_MS })
        else start()
      }, FIRST_SCREEN_MS)
    })
    /* Nuxt holds the other plugins until then: they too may read the styles, and have always found them there. */
    return loadState()?.styled
  },
})
