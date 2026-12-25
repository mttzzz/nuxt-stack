import { defineNuxtPlugin } from 'nuxt/app'

/* ПРЕДЗАГРУЗКА ПО ССЫЛКАМ ЖДЁТ ПЕРВОГО ЭКРАНА. Меню показывается вместе с ним, и Nuxt тут же взялся бы за код всех разделов, пока едут данные
   самой страницы. К этому сроку они обычно на месте, а щелчок не ждёт ничего. */
const FIRST_SCREEN_MS = 3000

let isShown = false
let show: () => void
const shown = new Promise<void>((resolve) => {
  show = resolve
})

/** `undefined` — ждать нечего. */
export const firstScreen = (): Promise<void> | undefined => (isShown ? undefined : shown)

/* `pre`: раньше самого Nuxt, который по этому хуку берётся за макет и middleware страницы. */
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
