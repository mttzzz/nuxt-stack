import { defineNuxtPlugin } from 'nuxt/app'

/* LINK PREFETCH WAITS FOR THE FIRST SCREEN. The menu appears together with it, and Nuxt would immediately
   start on the code of all sections while the page's own data is still loading. By this deadline the data
   has usually arrived, and a click waits for nothing. */
const FIRST_SCREEN_MS = 3000

let isShown = false
let show: () => void
const shown = new Promise<void>((resolve) => {
  show = resolve
})

/** `undefined`: nothing to wait for. */
export const firstScreen = (): Promise<void> | undefined => (isShown ? undefined : shown)

/* `pre`: ahead of Nuxt itself, which on this hook starts on the page's layout and middleware. */
export default defineNuxtPlugin({
  enforce: 'pre',
  setup(nuxtApp) {
    nuxtApp.hook('link:prefetch', firstScreen)
    nuxtApp.hook('app:mounted', () => {
      setTimeout(() => {
        isShown = true
        show()
      }, FIRST_SCREEN_MS)
    })
  },
})
