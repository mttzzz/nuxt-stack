import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { skipPrefetch } from './prefetch.ts'
import { SHELL } from './runtime/visible-area.ts'
import { addTheme, type Theme } from './ui-theme.ts'

/* Whatever is pinned to a screen edge sits on the visible part of the page (`--view-*`) and keeps clear
   of system areas (`--safe-*`): runtime/mobile.css. */
const VISIBLE = 'top-(--view-top) h-(--view-h)'

/* The close cross is pinned to the window corner, and the window's own padding does not move it. */
const CLOSE = 'end-[calc(1rem+var(--safe-right))]'

const THEME: Theme = {
  dashboardGroup: {
    base: `${SHELL} ${VISIBLE} pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left)`,
  },
  /* The default `min-h-svh` would keep the full screen height, and the bottom of the panel would go under the keyboard. */
  dashboardPanel: {
    slots: { root: 'min-h-[calc(var(--view-h)-var(--safe-bottom))]' },
  },
  dashboardSidebar: {
    slots: { root: 'min-h-[calc(var(--view-h)-var(--safe-bottom))]' },
  },
  modal: {
    variants: {
      fullscreen: {
        true: { content: `${VISIBLE} pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left)`, close: CLOSE },
        /* In the width, not in `max-width`: that one is the project's, and a wide window would go under the notch with it. The window stands
           in the middle, so both sides give as much as the wider area takes. */
        false: { content: 'w-[calc(100vw-2*max(1rem,var(--safe-left),var(--safe-right)))]' },
      },
    },
    /* Default margins, but no more than a tenth of the height: a phone held sideways with the keyboard up
       would be left with only half the window. */
    compoundVariants: [
      {
        scrollable: false,
        fullscreen: false,
        class: {
          content:
            'top-[calc(var(--view-top)+(var(--view-h)-var(--safe-bottom))/2)] max-h-[calc(var(--view-h)-var(--safe-bottom)-min(2rem,var(--view-h)*0.1))] sm:max-h-[calc(var(--view-h)-var(--safe-bottom)-min(4rem,var(--view-h)*0.1))]',
        },
      },
    ],
  },
  slideover: {
    compoundVariants: [
      { side: 'left', inset: false, class: { content: `${VISIBLE} pb-(--safe-bottom) pl-(--safe-left)` } },
      {
        side: 'right',
        inset: false,
        class: { content: `${VISIBLE} pr-(--safe-right) pb-(--safe-bottom)`, close: CLOSE },
      },
    ],
  },
  drawer: {
    compoundVariants: [
      {
        direction: 'bottom',
        inset: false,
        class: {
          content:
            'bottom-[calc(100dvh-var(--view-top)-var(--view-h))] max-h-[calc(var(--view-h)*0.96)] pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left)',
        },
      },
    ],
  },
  toaster: {
    compoundVariants: [
      {
        position: ['bottom-left', 'bottom-center', 'bottom-right'],
        class: { viewport: 'bottom-[calc(100dvh-var(--view-top)-var(--view-h)+max(1rem,var(--safe-bottom)))]' },
      },
      { position: ['top-right', 'bottom-right'], class: { viewport: 'right-[max(1rem,var(--safe-right))]' } },
      { position: ['top-left', 'bottom-left'], class: { viewport: 'left-[max(1rem,var(--safe-left))]' } },
    ],
  },
}

const COVER = 'viewport-fit=cover'

/* Without it there are empty bars on the sides in landscape. The rest of the string is the project's. */
function coverScreen(nuxt: Nuxt): void {
  const { head } = nuxt.options.app
  const entry = head.meta?.find((meta) => meta.name === 'viewport')
  const content = entry?.content ?? head.viewport ?? 'width=device-width, initial-scale=1'
  if (typeof content !== 'string' || content.includes('viewport-fit')) return
  if (entry) entry.content = `${content}, ${COVER}`
  else head.viewport = `${content}, ${COVER}`
}

/** Phone and tablet: the Nuxt UI layout and windows do not go under the on-screen keyboard, the notch and the bar at the bottom. */
export function setupMobile(nuxt: Nuxt): void {
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  const runtime = createResolver(import.meta.url)
  addPlugin({ src: runtime.resolve('./runtime/mobile.client.ts'), mode: 'client' })
  skipPrefetch('defaults/runtime/keyboard.ts', nuxt)
  nuxt.options.css.unshift(runtime.resolve('./runtime/mobile.css'))
  addTheme(THEME, nuxt)
  coverScreen(nuxt)
}
