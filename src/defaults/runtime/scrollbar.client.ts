import { defineNuxtPlugin } from 'nuxt/app'

/* Classic scrollbars (Windows, a Mac with a mouse) take room, and the layout moves as content starts or stops overflowing. There
   `scrollbar.css` takes the native bars away and thumbs are drawn over the content, as macOS does. A platform with overlay bars gets nothing,
   and does not even ask for the code of the thumbs: elsewhere it comes with the first move of the mouse, after the first screen. */

const MARK = 'data-nuxt-stack-scrollbar'
/* The keyboard and the page itself scroll without a mouse. */
const WANTED = ['pointermove', 'scroll'] as const

export default defineNuxtPlugin(() => {
  const root = document.documentElement
  const probe = document.body.appendChild(document.createElement('div'))
  probe.style.cssText = 'height:50px;overflow:scroll'
  const takesRoom = (): boolean => probe.offsetWidth > probe.clientWidth
  const isClassic = takesRoom()
  if (isClassic) root.setAttribute(MARK, '')
  /* Firefox has no pseudo-element to take its bar away with: it keeps the thin native one. */
  const isTaken = isClassic && !takesRoom()
  probe.remove()
  if (!isTaken) {
    root.removeAttribute(MARK)
    return
  }

  async function load(first: Event): Promise<void> {
    try {
      const { startThumbs } = await import('./scrollbar-thumbs.ts')
      startThumbs(root, first)
    } catch {
      /* Without the thumbs the native bars are needed. */
      root.removeAttribute(MARK)
    }
  }
  function draw(event: Event): void {
    for (const type of WANTED) document.removeEventListener(type, draw, true)
    void load(event)
  }
  for (const type of WANTED) document.addEventListener(type, draw, { capture: true, passive: true })
})
