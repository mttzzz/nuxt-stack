import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { addTheme, type Theme } from './ui-theme.ts'

/* Что закреплено у края экрана, стоит на видимой части страницы (`--view-*`) и отступает от системных зон (`--safe-*`): runtime/mobile.css. */
const VISIBLE = 'top-(--view-top) h-(--view-h)'

/* Крестик закреплён в углу окна, и отступ самого окна его не двигает. */
const CLOSE = 'end-[calc(1rem+var(--safe-right))]'

const THEME: Theme = {
  dashboardGroup: {
    base: `${VISIBLE} pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left)`,
  },
  /* Заводские `min-h-svh` держали бы высоту всего экрана, и низ панели ушёл бы под клавиатуру. */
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
      },
    },
    /* Поля заводские, но не больше десятой части высоты: телефону лёжа с клавиатурой от окна осталась бы половина. */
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
        class: { content: 'bottom-[calc(100dvh-var(--view-top)-var(--view-h))] max-h-[calc(var(--view-h)*0.96)]' },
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

/* Без него в положении лёжа по бокам пустые полосы. Остальное в строке — проекта. */
function coverScreen(nuxt: Nuxt): void {
  const { head } = nuxt.options.app
  const entry = head.meta?.find((meta) => meta.name === 'viewport')
  const content = entry?.content ?? head.viewport ?? 'width=device-width, initial-scale=1'
  if (typeof content !== 'string' || content.includes('viewport-fit')) return
  if (entry) entry.content = `${content}, ${COVER}`
  else head.viewport = `${content}, ${COVER}`
}

/** Телефон и планшет: каркас и окна Nuxt UI не уходят под экранную клавиатуру, вырез и полоску внизу. */
export function setupMobile(nuxt: Nuxt): void {
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  const runtime = createResolver(import.meta.url)
  addPlugin({ src: runtime.resolve('./runtime/mobile.client.ts'), mode: 'client' })
  nuxt.options.css.unshift(runtime.resolve('./runtime/mobile.css'))
  addTheme(THEME, nuxt)
  coverScreen(nuxt)
}
